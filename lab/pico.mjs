// A Raspberry Pi Pico (RP2040) node running real MicroPython firmware, emulated by rp2040js.
// Works in Node and in a browser worker. The MicroPython REPL is on USB CDC (what `mpremote` talks to);
// UART0 (GP0 TX / GP1 RX) is a real serial line the bench can wire to a Linux node's /dev/ttyTB0.
// The rp2040js module is passed in (`rp`), so the same file runs under Node and in a bundled browser worker.

const FLASH = 0x10000000;
const te = new TextEncoder(), td = new TextDecoder();

export function loadUF2(rp2040, uf2) {
  const dv = new DataView(uf2.buffer, uf2.byteOffset, uf2.byteLength);
  let blocks = 0;
  for (let off = 0; off + 512 <= uf2.length; off += 512) {
    if (dv.getUint32(off, true) !== 0x0a324655 || dv.getUint32(off + 4, true) !== 0x9e5d5157) continue;
    const addr = dv.getUint32(off + 12, true), size = dv.getUint32(off + 16, true);
    if (addr < FLASH) continue;
    rp2040.flash.set(uf2.subarray(off + 32, off + 32 + size), addr - FLASH);
    blocks++;
  }
  if (!blocks) throw new Error('not a UF2 image');
  return blocks;
}

// rp2040js re-raises the UART TX interrupt on every check, so after MicroPython clears it (UARTICR) it fires
// again forever and the firmware never leaves the IRQ handler. Real hardware raises it when the TX FIFO drains
// to its trigger level; TX is instant here, so raise it once per written byte (and on enabling the mask).
const UARTTXINTR = 1 << 5;
function fixUartTxIrq(u) {
  u.checkInterrupts = function () { this.rp2040.setInterrupt(this.irq, !!(this.interruptStatus & this.interruptMask)); };
  const write = u.writeUint32.bind(u);
  u.writeUint32 = function (offset, value) {
    if (offset === 0x0 || (offset === 0x38 && value & UARTTXINTR && !(this.interruptMask & UARTTXINTR))) this.interruptStatus |= UARTTXINTR;
    write(offset, value);
    if (offset === 0x0) this.checkInterrupts();
  };
}

// rp2040js maps flash for reading (XIP) but its SSI ignores the SPI-flash commands, so the firmware cannot erase
// or program flash and MicroPython ends up with no filesystem. Emulate a W25Q16 behind the SSI: commands are
// framed by the chip select that the boot ROM forces through IO_QSPI GPIO_QSPI_SS_CTRL (outover 2 = low).
function emulateFlash(mcu, onWrite = () => {}) {
  const flash = mcu.flash;
  const ssi = mcu.peripherals[0x18000], ioq = mcu.peripherals[0x40018];
  const regs = new Map();
  let cs = false, cmd = [], wel = false;
  const rx = [];
  ioq.readUint32 = (off) => regs.get(off) ?? 0;
  ioq.writeUint32 = (off, v) => {
    regs.set(off, v);
    if (off === 0x0c) {
      const low = ((v >> 8) & 3) === 2;
      if (low !== cs) { if (!low) finish(); cs = low; cmd = []; }
    }
  };
  const addr = () => (cmd[1] << 16) | (cmd[2] << 8) | cmd[3];
  const finish = () => {
    const op = cmd[0];
    if (op === 0x20 && wel && cmd.length >= 4) { const a = addr() & ~0xfff; flash.fill(0xff, a, a + 0x1000); onWrite(a, 0x1000); }
    if (op === 0xd8 && wel && cmd.length >= 4) { const a = addr() & ~0xffff; flash.fill(0xff, a, a + 0x10000); onWrite(a, 0x10000); }
    if (op === 0x52 && wel && cmd.length >= 4) { const a = addr() & ~0x7fff; flash.fill(0xff, a, a + 0x8000); onWrite(a, 0x8000); }
    if (op === 0x02 && wel && cmd.length > 4) {
      const a = addr();
      for (let i = 4; i < cmd.length; i++) { const p = (a & ~0xff) | ((a + i - 4) & 0xff); flash[p] &= cmd[i]; }
      onWrite(a & ~0xff, 0x100);
    }
    if (op === 0x06) wel = true; else if ([0x02, 0x04, 0x20, 0x52, 0xd8].includes(op)) wel = false;
  };
  const reply = (b) => {
    if (!cs) return 0;
    cmd.push(b);
    const op = cmd[0], i = cmd.length - 1;
    if (op === 0x05 || op === 0x35) return 0;                                 // status: never busy
    if (op === 0x9f) return [0, 0xef, 0x40, 0x15][i] ?? 0;                    // JEDEC id: Winbond W25Q16
    if (op === 0x4b) return i >= 5 ? [0xe6, 0x60, 0x58, 0x38, 0x83, 0x48, 0x29, 0x2a][(i - 5) & 7] : 0; // unique id
    if (op === 0x03 && i >= 4) return flash[(addr() + i - 4) % flash.length];
    return 0;
  };
  const read = ssi.readUint32.bind(ssi), write = ssi.writeUint32.bind(ssi);
  ssi.readUint32 = (off) => {
    if (off === 0x28) return 0x2 | 0x4 | (rx.length ? 0x8 : 0);               // SR: TFNF | TFE | RFNE
    if (off === 0x24) return rx.length;                                        // RXFLR
    if (off === 0x60) return rx.length ? rx.shift() : 0;                       // DR0
    return read(off);
  };
  ssi.writeUint32 = (off, v) => {
    if (off === 0x60) { rx.push(reply(v & 0xff)); if (rx.length > 16) rx.shift(); return; }
    if (off === 0x08 && !(v & 1)) rx.length = 0;                               // disabling the SSI flushes its FIFOs
    write(off, v);
  };
}

const u32 = (bytes) => new Uint32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
const pyStr = (s) => JSON.stringify(s); // a JSON string is a valid Python string literal

export class Pico {
  constructor({ rp, bootrom, firmware, onLog = () => {}, onFlashWrite }) {
    this.rp = rp;
    this.sim = new rp.Simulator();
    this.mcu = this.sim.rp2040;
    this.mcu.logger = new rp.ConsoleLogger(rp.LogLevel.Error);
    this.mcu.loadBootrom(u32(bootrom));
    this.mcu.flash.fill(0xff);   // erased flash, so MicroPython formats its filesystem on first boot like a new board
    loadUF2(this.mcu, firmware);
    emulateFlash(this.mcu, onFlashWrite);
    this.onLog = onLog;
    this.buf = '';          // REPL output not yet consumed by a waiter
    this.waiters = [];
    this.cdc = new rp.USBCDC(this.mcu.usbCtrl);
    this.cdc.onDeviceConnected = () => { this.connected = true; this.cdc.sendSerialByte(13); };
    this.cdc.onSerialData = (b) => this.#out(td.decode(b));
    this.uartTx = [() => {}, () => {}];
    this.mcu.uart.forEach((u, n) => { fixUartTxIrq(u); u.onByte = (v) => this.uartTx[n](v); });
    this.queue = Promise.resolve();
  }

  #out(s) {
    this.onLog(s);
    this.buf += s;
    if (this.buf.length > 65536) this.buf = this.buf.slice(-32768);
    for (const w of [...this.waiters]) w();
  }

  until(marker, ms = 20000) {
    return new Promise((resolve, reject) => {
      const check = () => {
        const i = this.buf.indexOf(marker);
        if (i < 0) return;
        const before = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + marker.length);
        done(); resolve(before);
      };
      const timer = setTimeout(() => { done(); reject(new Error(`pico: no ${JSON.stringify(marker)} within ${ms / 1000}s`)); }, ms);
      const done = () => { clearTimeout(timer); this.waiters = this.waiters.filter((w) => w !== check); };
      this.waiters.push(check); check();
    });
  }

  // The emulated USB CDC buffers only 512 bytes toward the device, so feed it as it drains (like USB flow control).
  send(text) {
    (this.outQ ??= []).push(...te.encode(text));
    if (this.pumping) return;
    this.pumping = true;
    const fifo = this.cdc.txFIFO;
    const step = () => {
      let n = 0;
      while (n < this.outQ.length && fifo.itemCount < 448) this.cdc.sendSerialByte(this.outQ[n++]);
      this.outQ.splice(0, n);
      if (this.outQ.length) setTimeout(step, 1); else this.pumping = false;
    };
    step();
  }

  async boot(ms = 60000) {
    this.mcu.core.PC = 0x10000000;
    this.sim.execute();
    await this.until('>>> ', ms);
    this.buf = '';
  }

  // Run a snippet in raw REPL mode and return its stdout; a Python error rejects with the traceback.
  exec(code, ms = 20000) {
    const run = async () => {
      this.buf = '';
      this.send('\r\x03\x03\x01');                 // interrupt whatever runs, enter raw REPL
      await this.until('raw REPL; CTRL-B to exit\r\n>', ms);
      this.send(code.replace(/\r/g, '') + '\x04');
      await this.until('OK', ms);
      const out = await this.until('\x04', ms);
      const err = await this.until('\x04>', ms);
      this.send('\x02');                           // back to the friendly REPL
      if (err.trim()) throw new Error(err.trim());
      return out;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async putFile(path, text) {
    const chunks = text.match(/[\s\S]{1,600}/g) ?? [''];
    await this.exec(`f=open(${pyStr(path)},'w')\nf.close()`);
    for (const c of chunks) await this.exec(`f=open(${pyStr(path)},'a')\nf.write(${pyStr(c)})\nf.close()`);
  }

  // Soft reset: MicroPython re-runs boot.py and main.py, like pressing reset on a board that has files on it.
  async restart() {
    await this.queue;
    this.buf = '';
    this.send('\r\x03\x03\x02\x04');
  }

  interrupt() { this.send('\x03\x03'); }

  stop() { this.sim.stop(); }

  // --- pins and buses ---
  onPin(n, cb) {
    let last;
    this.mcu.gpio[n].addListener(() => {
      const s = this.mcu.gpio[n].value;
      const v = s === this.rp.GPIOPinState.High ? 1 : s === this.rp.GPIOPinState.Low ? 0 : null;
      if (v !== null && v !== last) { last = v; cb(v); }
    });
  }
  setPin(n, v) { this.mcu.gpio[n].setInputValue(!!v); }
  setAdc(ch, volts) { this.mcu.adc.channelValues[ch] = Math.max(0, Math.min(4095, Math.round((volts / 3.3) * 4095))); }
  uartWrite(n, bytes) { for (const b of bytes) this.mcu.uart[n].feedByte(b); }

  // devices: { [addr]: { write(byte), read() -> byte, start?(), stop?() } }
  // Answers both the I2C block and software (bit-banged) I2C on the same pins: MicroPython's rp2 port does
  // zero-length writes, which is what i2c.scan() sends, by bit-banging because the hardware can't.
  attachI2C(bus, devices, { sda = bus ? 6 : 8, scl = bus ? 7 : 9 } = {}) {
    const i2c = this.mcu.i2c[bus];
    let dev = null;
    i2c.onStart = () => i2c.completeStart();
    i2c.onConnect = (addr) => { dev = devices[addr] ?? null; dev?.start?.(); i2c.completeConnect(!!dev); };
    i2c.onWriteByte = (v) => { dev?.write(v); i2c.completeWrite(!!dev); };
    i2c.onReadByte = () => i2c.completeRead(dev ? dev.read() & 0xff : 0xff);
    i2c.onStop = () => { dev?.stop?.(); dev = null; i2c.completeStop(); };
    this.#softI2C(this.mcu.gpio[sda], this.mcu.gpio[scl], devices);
  }

  #softI2C(sdaPin, sclPin, devices) {
    const SIO = 5;
    const pulled = (p) => p.functionSelect === SIO && p.outputEnable && !p.outputValue;
    let sda = 1, scl = 1, devSda = false, busy = false;
    let state = 'idle', byte = 0, bits = 0, dev = null, reading = false, out = 0;
    const update = () => {
      if (busy) return;
      busy = true;
      const nSda = pulled(sdaPin) || devSda ? 0 : 1, nScl = pulled(sclPin) ? 0 : 1;
      const was = { sda, scl };
      sda = nSda; scl = nScl;
      sdaPin.setInputValue(!!sda); sclPin.setInputValue(!!scl);
      if (was.scl && scl && was.sda !== sda) {
        if (!sda) { state = 'addr'; byte = 0; bits = 0; devSda = false; }                  // START / repeated START
        else { dev?.stop?.(); state = 'idle'; dev = null; devSda = false; }                 // STOP
      } else if (!was.scl && scl) {                                                          // SCL rising: sample
        if ((state === 'addr' || state === 'write') && bits < 8) { byte = (byte << 1) | sda; bits++; }
        else if (state === 'mack') { if (sda) state = 'idle'; else { state = 'read'; out = dev.read() & 0xff; bits = 0; } } // NACK ends a read
      } else if (was.scl && !scl) {                                                          // SCL falling: drive
        if ((state === 'addr' || state === 'write') && bits === 8) {
          let ack = false;
          if (state === 'addr') { dev = devices[byte >> 1] ?? null; reading = !!(byte & 1); ack = !!dev; if (dev) dev.start?.(); }
          else { ack = !!dev; dev?.write(byte); }
          devSda = ack; state = ack ? 'ack' : 'idle'; bits = 0; byte = 0;
        } else if (state === 'ack') {
          devSda = false;
          state = reading ? 'read' : 'write';
          if (reading) { out = dev.read() & 0xff; bits = 0; }
        }
        if (state === 'read') {
          if (bits < 8) { devSda = !((out >> (7 - bits)) & 1); bits++; }
          else { devSda = false; state = 'mack'; }
        }
        const fix = pulled(sdaPin) || devSda ? 0 : 1;
        if (fix !== sda) { sda = fix; sdaPin.setInputValue(!!sda); }
      }
      busy = false;
    };
    sdaPin.addListener(update); sclPin.addListener(update);
    update();
  }

  // devices: { [csPin]: { select?(), transfer(byte) -> byte } }; a device answers only while its CS pin is low.
  attachSPI(bus, devices) {
    const spi = this.mcu.spi[bus];
    let selected = null;
    for (const cs of Object.keys(devices)) this.onPin(+cs, (v) => {
      if (v === 0) { selected = devices[cs]; selected.select?.(); } else if (selected === devices[cs]) selected = null;
    });
    spi.onTransmit = (v) => spi.completeTransmit(selected ? selected.transfer(v) & 0xff : 0xff);
  }
}

const b64 = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** The Pico's board as the bench sees it: the same messages guest/periphd.py speaks for a Linux node
 *  (hello, gpio, pull, i2c_word, uart), plus `adc` (volts on ADC0-3 = GP26-29) and `spi_word` (a 32-bit
 *  frame an SPI sensor answers, e.g. a MAX31855 thermocouple). `wiring` lists the I2C/SPI buses parts use. */
export function picoBoard(pico, emit, { i2c = [], spi = [], screens = [] } = {}) {
  const i2cDevs = [{}, {}], spiDevs = [{}, {}];
  for (const s of screens) i2cDevs[s.bus][s.addr] = ssd1306((f) => emit({ t: 'screen', id: s.id, w: 128, h: 64, on: f.on, invert: f.invert, fb: b64(f.ram) }));
  for (const b of i2c) pico.attachI2C(b.bus, i2cDevs[b.bus], { sda: b.sda, scl: b.scl });
  for (const x of spi) spiDevs[x.bus][x.cs] = { word: 0, i: 0, select() { this.i = 0; }, transfer() { return (this.word >>> (24 - 8 * (this.i++ & 3))) & 0xff; } };
  for (const b of [...new Set(spi.map((x) => x.bus))]) pico.attachSPI(b, spiDevs[b]);
  // a register-pointer chip (TMP102, ADS1115): the first byte written after START selects the register
  const regDevice = () => ({ regs: {}, ptr: 0, w: 0, r: 0, start() { this.w = 0; this.r = 0; }, write(v) { if (this.w++ === 0) this.ptr = v; },
    read() { const r = this.regs[this.ptr] ?? [0, 0]; return r[this.r++ % r.length] ?? 0; } });
  const GPIOS = 29;
  const levels = new Array(GPIOS).fill(0);
  for (let n = 0; n < GPIOS; n++) pico.onPin(n, (v) => { levels[n] = v; emit({ t: 'gpio', line: n, value: v }); });
  let out = [], timer = null;
  pico.uartTx[0] = (b) => {
    out.push(b);
    timer ??= setTimeout(() => { timer = null; const d = out; out = []; emit({ t: 'uart', data: b64(d) }); }, 3);
  };
  return {
    hello() { emit({ t: 'hello', lines: GPIOS, gpio: levels.slice(), tty: 'UART0' }); },
    message(m) {
      if (m.t === 'pull') pico.setPin(m.line, m.value);
      else if (m.t === 'adc') pico.setAdc(m.ch, m.volts);
      else if (m.t === 'uart') pico.uartWrite(0, unb64(m.data));
      else if (m.t === 'spi_word') { const d = spiDevs[m.bus ?? 0][m.cs]; if (d) d.word = m.value >>> 0; else emit({ t: 'error', error: `no SPI device on CS ${m.cs}` }); }
      else if (m.t === 'i2c_word' || m.t === 'i2c_byte') {
        const dev = (i2cDevs[m.bus ?? 0][m.addr] ??= regDevice());
        // the value is what an SMBus word write would put on the wire: low byte first
        dev.regs[m.reg] = m.t === 'i2c_word' ? [m.value & 0xff, (m.value >> 8) & 0xff] : [m.value & 0xff];
      }
    },
  };
}

/** A Pico node for the bench: deploy files, reset to run main.py, Ctrl-C to stop, and its console output. */
export class PicoNode {
  constructor({ rp, bootrom, firmware, wiring, onBoard = () => {} }) {
    this.log = '';
    this.pico = new Pico({ rp, bootrom, firmware, onLog: (s) => { this.log += s; if (this.log.length > 200000) this.log = this.log.slice(-100000); } });
    this.board = picoBoard(this.pico, (m) => this.onBoard(m), wiring);
    this.onBoard = onBoard;
  }
  async boot() { await this.pico.boot(); this.board.hello(); return { micropython: (await this.pico.exec('import sys\nprint(sys.version)')).trim() }; }
  async putFile(path, text) { await this.pico.putFile(path, text); }
  async start() { this.log = ''; await this.pico.restart(); }
  async stop() { this.pico.interrupt(); await new Promise((r) => setTimeout(r, 100)); }
  async exec(code) { return this.pico.exec(code); }
  logs(lines = 40) { return this.log.replace(/\r/g, '').split('\n').slice(-lines).join('\n'); }
  clearLogs() { this.log = ''; }
  hello() { this.board.hello(); }
  /** How fast the emulated chip runs against the wall clock since the last call (1 = real time). The
   *  emulator is not paced: MicroPython's clock is simulated time, so a loaded host makes the Pico slow. */
  speed() {
    const wall = performance.now(), sim = this.pico.sim.clock.nanos / 1e6;
    const r = this.lastSpeed && wall - this.lastSpeed.wall > 200 ? (sim - this.lastSpeed.sim) / (wall - this.lastSpeed.wall) : null;
    this.lastSpeed = { wall, sim };
    return r;
  }
}

/** Wiring a Pico needs for the parts a project puts on it. */
export function picoWiring(parts, node) {
  const mine = parts.filter((p) => p.node === node);
  const i2c = [...new Map(mine.filter((p) => ['tmp102', 'ads1115', 'ssd1306'].includes(p.type)).map((p) => [p.bus ?? 0, { bus: p.bus ?? 0, sda: p.sda, scl: p.scl }])).values()];
  const screens = mine.filter((p) => p.type === 'ssd1306').map((p) => ({ id: p.id, bus: p.bus ?? 0, addr: Number(p.addr ?? 0x3c) }));
  const spi = mine.filter((p) => p.type === 'max31855').map((p) => ({ bus: p.bus ?? 0, cs: p.cs }));
  return { i2c, spi, screens };
}

/** An SSD1306 OLED controller (128x64, I2C) as the driver talks to it: after START a control byte (0x00 command
 *  stream, 0x40 data stream, 0x80/0xC0 a single command/data byte), then commands with their parameters, or
 *  pixel data into the GDDRAM (8 pages of 128 bytes, each byte a column of 8 pixels, LSB on top) at the column
 *  and page window set by 0x21/0x22 in horizontal addressing mode. Calls onFrame after the picture changes. */
function ssd1306(onFrame) {
  const ram = new Uint8Array(1024);
  const PARAMS = { 0x20: 1, 0x21: 2, 0x22: 2, 0x81: 1, 0xa8: 1, 0xd3: 1, 0xd5: 1, 0xd9: 1, 0xda: 1, 0xdb: 1, 0x8d: 1 };
  let ctrl = null, cmd = [], need = 0, col0 = 0, col1 = 127, page0 = 0, page1 = 7, col = 0, page = 0, on = false, invert = false, dirty = false, timer = null;
  const changed = () => { dirty = true; timer ??= setTimeout(() => { timer = null; if (dirty) { dirty = false; onFrame({ ram, on, invert }); } }, 40); };
  const command = (c) => {
    if (cmd.length === 0) { cmd = [c]; need = PARAMS[c] ?? 0; } else { cmd.push(c); need--; }
    if (need > 0) return;
    const [op, a, b] = cmd; cmd = [];
    if (op === 0x21) { col0 = a & 127; col1 = b & 127; col = col0; }
    else if (op === 0x22) { page0 = a & 7; page1 = b & 7; page = page0; }
    else if (op === 0xae || op === 0xaf) { on = op === 0xaf; changed(); }
    else if (op === 0xa6 || op === 0xa7) { invert = op === 0xa7; changed(); }
    else if (op >= 0xb0 && op <= 0xb7) page = op & 7;                         // page addressing mode
    else if (op < 0x10) col = (col & 0xf0) | op;
    else if (op < 0x20) col = (col & 0x0f) | ((op & 0x0f) << 4);
  };
  const datum = (v) => {
    ram[page * 128 + col] = v; changed();
    if (col < col1) col++; else { col = col0; page = page < page1 ? page + 1 : page0; }
  };
  return {
    start() { ctrl = null; },
    write(v) {
      if (ctrl === null) { ctrl = v; return; }
      if (ctrl & 0x40) datum(v); else command(v);
      if (ctrl & 0x80) ctrl = null;                                             // Co = 1: a control byte follows
    },
    read() { return 0; },
  };
}
