// Driving a node through its console, shared by the Node.js scripts and the page. No imports.
export const PI_CMDLINE = 'console=hvc0 loglevel=3 root=/dev/wda rw init=/usr/lib/systemd/systemd systemd.unit=multi-user.target systemd.show_status=0 i2c_stub.chip_addr=0x48,0x49';

const ROUTER_IP = '10.9.0.254';
export const clean =(s) => s.replace(/\x1b\][^\x07]*\x07/g, '').replace(/\x1b\[[0-9;?!]*[a-zA-Z]/g, '').replace(/[\r\0]/g, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function nodeConsole(name, write) {
  let out = '', seq = 0, chain = Promise.resolve();
  const dec = new TextDecoder();
  const until = async (text, limit, from = 0) => {
    const start = Date.now();
    while (!clean(out.slice(from)).includes(text)) {
      if (Date.now() - start > limit) throw new Error(`${name}: no "${text}" within ${limit / 1000}s\n${clean(out).slice(-1200)}`);
      await sleep(100);
    }
  };
  const run = async (cmd, limit) => {
    const id = ++seq, from = out.length;
    // the marker is split in the typed text, so an echo of the command cannot match it. The command reads
    // /dev/null, not the console: a program that reads its terminal (apt, dpkg) would otherwise eat the marker line
    write(`{ ${cmd}\n} < /dev/null\necho __END""${id}__\n`);
    await until(`__END${id}__`, limit, from);
    const s = clean(out.slice(from));
    return s.slice(0, s.indexOf(`__END${id}__`)).trim();
  };
  /** Run one command and return what it printed. Commands run one at a time, in the order they were asked for. */
  const sh = (cmd, limit = 90000) => {
    const p = chain.then(() => run(cmd, limit));
    chain = p.catch(() => {});
    return p;
  };
  return {
    name, sh, until,
    feed: (bytes) => { out += dec.decode(bytes, { stream: true }); if (out.length > 400000) out = out.slice(-200000); },
    get output() { return out; },
    /** For a node made by scripts/pi-prepare.sh: wait for start-up, then set the host name and a static address. */
    async piReady(address, memMiB, limit = 400000) {
      // write nothing before the node reads its console; the boot report ends with UKR-END
      await until('UKR-END', limit);
      // the login shell can come well after the report on a busy host; if its prompt does not show, press Enter
      // now and then (once the report is out the console is read, and Enter makes the shell print it again)
      for (let waited = 0; ; waited += 30000) {
        try { await until(':~# ', 30000); break; } catch (e) { if (waited >= 300000) throw e; write('\n'); }
      }
      write("\nbind 'set enable-bracketed-paste off' 2>/dev/null; stty -echo; set +m; PS1=''; PS2=''; export PATH=/usr/sbin:/usr/bin:/sbin:/bin\n");
      await sleep(2000);
      await sh(`hostname ${name}; nmcli device set eth0 managed no; sleep 2; ip addr flush dev eth0; ip link set eth0 up; ip addr add ${address}/24 dev eth0`);
      // the bench router (net/router.mjs) is the default gateway and the DNS server; without a router these just fail quietly
      await sh(`ip route replace default via ${ROUTER_IP} dev eth0; rm -f /etc/resolv.conf; echo nameserver ${ROUTER_IP} > /etc/resolv.conf`);
      // a misspelt SDK option is silently ignored (the default is 2048 MiB), so check what the node really got
      const total = +(await sh("awk '/MemTotal/{print int($2/1024)}' /proc/meminfo"));
      if (!(total > memMiB * 0.8 && total <= memMiB)) throw new Error(`${name}: asked for ${memMiB} MiB, the node sees ${total} MiB`);
      return { totalMiB: total, bootSeconds: +(clean(out).match(/UKR state=\S+ at ([\d.]+)/)?.[1] ?? NaN) };
    },
    /** Write a file into the node (the console takes lines of limited length, so it goes in base64 pieces). */
    async putFile(path, base64) {
      await sh(`rm -f ${path}.b64`);
      for (let i = 0; i < base64.length; i += 1500) await sh(`echo ${base64.slice(i, i + 1500)} >> ${path}.b64`);
      await sh(`base64 -d ${path}.b64 > ${path} && rm ${path}.b64`);
    },
  };
}
