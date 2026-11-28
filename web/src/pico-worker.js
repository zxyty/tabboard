// One Pico (RP2040 + MicroPython) per Web Worker; bundled by esbuild into vendor/pico-worker.js.
// The page calls PicoNode methods by name ({t: 'call'}); board messages go both ways ({t: 'board'}).
import * as rp from 'rp2040js';
import { PicoNode } from '../../lab/pico.mjs';

let node = null, created;
// calls and board messages can arrive while the firmware is still downloading: they wait for the node
const made = new Promise((resolve) => { created = resolve; });
const bytes = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.arrayBuffer(); }).then((b) => new Uint8Array(b));

self.onmessage = async ({ data: m }) => {
  if (m.t === 'start') {
    try {
      const [bootrom, firmware] = await Promise.all([bytes(m.bootrom), bytes(m.firmware)]);
      node = new PicoNode({ rp, bootrom, firmware, wiring: m.wiring, onBoard: (msg) => self.postMessage({ t: 'board', m: msg }) });
      created();
      self.postMessage({ t: 'ready', info: await node.boot() });
    } catch (e) {
      self.postMessage({ t: 'error', message: String(e?.message ?? e) });
    }
  } else if (m.t === 'board') { await made; node.board.message(m.m); }
  else if (m.t === 'call') {
    try { await made; self.postMessage({ t: 'result', id: m.id, value: await node[m.fn](...(m.args ?? [])) }); }
    catch (e) { self.postMessage({ t: 'result', id: m.id, error: String(e?.message ?? e) }); }
  }
};
