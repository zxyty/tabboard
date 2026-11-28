// One node per Web Worker. Ethernet frames go to the page, where the virtual switch lives, and come back.
// The node's peripheral daemon (guest/periphd.py) connects over vsock; its byte stream is relayed to the page.
import { createKernel } from './uk/web.mjs';

const PERIPH_PORT = 5600;
const enc = new TextEncoder();
let vm, kernelObject, periph = null;
self.onmessage = async ({ data: m }) => {
  if (m.t === 'frame') kernelObject?.receiveFrame(m.f);
  else if (m.t === 'input') vm?.write(m.s);
  else if (m.t === 'sync') vm?.sync({ timeout: 20000 }).then((ok) => self.postMessage({ t: 'synced', id: m.id, ok }), () => self.postMessage({ t: 'synced', id: m.id, ok: false }));
  else if (m.t === 'periph-send') periph?.write(enc.encode(JSON.stringify(m.m) + '\n')).catch(() => {});
  else if (m.t === 'start') {
    try {
      const net = {
        mac: Uint8Array.from(m.mac),
        attach(k) { kernelObject = k; },
        send(frame) { const f = frame.slice(); self.postMessage({ t: 'frame', f }, [f.buffer]); },
      };
      vm = await createKernel({
        kernel: m.kernel, initrd: null, cmdline: m.cmdline, memoryMiB: m.memory, memoryFallbackMiB: [],
        // with `persist`, the node's writes (installed packages, files) are kept in IndexedDB for the next visit
        disks: [{ kind: 'http', url: m.disk, ...(m.persist ? { persist: m.persist } : {}) }], net, worker: false,
      });
      vm.onOutput((b) => self.postMessage({ t: 'out', b: b.slice() }));
      vm.vsock.listen(PERIPH_PORT, async (conn) => {
        periph = conn.writable.getWriter();
        self.postMessage({ t: 'periph-open' });
        try { for await (const chunk of conn.readable) self.postMessage({ t: 'periph-data', b: chunk.slice() }); } catch {}
        periph = null;
        self.postMessage({ t: 'periph-close' });
      });
      self.postMessage({ t: 'started' });
    } catch (e) {
      self.postMessage({ t: 'error', message: String(e?.message ?? e) });
    }
  }
};
