// Driving a node through its console, shared by the Node.js scripts and the page. No imports.
export const PI_CMDLINE = 'console=hvc0 loglevel=3 root=/dev/wda rw init=/usr/lib/systemd/systemd systemd.unit=multi-user.target systemd.show_status=0';

export const clean = (s) => s.replace(/\x1b\][^\x07]*\x07/g, '').replace(/\x1b\[[0-9;?!]*[a-zA-Z]/g, '').replace(/[\r\0]/g, '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function nodeConsole(name, write) {
  let out = '', seq = 0;
  const dec = new TextDecoder();
  const until = async (text, limit, from = 0) => {
    const start = Date.now();
    while (!clean(out.slice(from)).includes(text)) {
      if (Date.now() - start > limit) throw new Error(`${name}: no "${text}" within ${limit / 1000}s\n${clean(out).slice(-1200)}`);
      await sleep(200);
    }
  };
  /** Run one command and return what it printed. */
  const sh = async (cmd, limit = 90000) => {
    const id = ++seq, from = out.length;
    // the marker is split in the typed text, so an echo of the command cannot match it
    write(`${cmd}\necho __END""${id}__\n`);
    await until(`__END${id}__`, limit, from);
    const s = clean(out.slice(from));
    return s.slice(0, s.indexOf(`__END${id}__`)).trim();
  };
  return {
    name, sh, until,
    feed: (bytes) => { out += dec.decode(bytes, { stream: true }); },
    get output() { return out; },
    /** For a node made by scripts/pi-prepare.sh: wait for start-up, then set the host name and a static address. */
    async piReady(address, memMiB, limit = 400000) {
      // write nothing before the node reads its console; the boot report ends with UKR-END
      await until('UKR-END', limit);
      await until(':~# ', 60000);
      write("\nbind 'set enable-bracketed-paste off' 2>/dev/null; stty -echo; PS1=''; export PATH=/usr/sbin:/usr/bin:/sbin:/bin\n");
      await sleep(2000);
      await sh(`hostname ${name}; nmcli device set eth0 managed no; sleep 2; ip addr flush dev eth0; ip link set eth0 up; ip addr add ${address}/24 dev eth0`);
      // a misspelt SDK option is silently ignored (the default is 2048 MiB), so check what the node really got
      const total = +(await sh("awk '/MemTotal/{print int($2/1024)}' /proc/meminfo"));
      if (!(total > memMiB * 0.8 && total <= memMiB)) throw new Error(`${name}: asked for ${memMiB} MiB, the node sees ${total} MiB`);
      return { totalMiB: total, bootSeconds: +(clean(out).match(/UKR state=\S+ at ([\d.]+)/)?.[1] ?? NaN) };
    },
    /** Write a small text file into the node (the console takes short lines only). */
    async putFile(path, base64) {
      await sh(`rm -f ${path}.b64`);
      for (let i = 0; i < base64.length; i += 800) await sh(`echo ${base64.slice(i, i + 800)} >> ${path}.b64`);
      await sh(`base64 -d ${path}.b64 > ${path}`);
    },
  };
}
