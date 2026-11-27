// One node per Web Worker. Ethernet frames go to the page, where the virtual switch lives, and come back.
import { createKernel } from './uk/web.mjs';

let vm, kernelObject;
self.onmessage = async ({ data: m }) => {
  if (m.t === 'frame') kernelObject?.receiveFrame(m.f);
  else if (m.t === 'input') vm?.write(m.s);
  else if (m.t === 'start') {
    try {
      const net = {
        mac: Uint8Array.from(m.mac),
        attach(k) { kernelObject = k; },
        send(frame) { const f = frame.slice(); self.postMessage({ t: 'frame', f }, [f.buffer]); },
      };
      vm = await createKernel({
        kernel: m.kernel, initrd: null, cmdline: m.cmdline, memoryMiB: m.memory, memoryFallbackMiB: [],
        disks: [{ kind: 'http', url: m.disk }], net, worker: false,
      });
      vm.onOutput((b) => self.postMessage({ t: 'out', b: b.slice() }));
      self.postMessage({ t: 'started' });
    } catch (e) {
      self.postMessage({ t: 'error', message: String(e?.message ?? e) });
    }
  }
};
