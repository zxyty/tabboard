# Tabboard

**A bench of development boards in a browser tab** — several Linux nodes and microcontrollers, wired together, for building and testing IoT systems without the hardware.

[中文说明](README.zh-CN.md)

> **Early experiments.** A first page runs two Linux nodes in a browser tab; most of the idea below does not exist yet. Read "Status" before expecting anything.

<p align="center"><img src="docs/images/lab.png" alt="Two Raspberry Pi OS nodes in one browser tab: the sensor publishes five MQTT readings and the gateway receives them" width="860"></p>

## The idea
- **Linux nodes** — [unkernel](https://github.com/pithings/unkernel) (Linux compiled to WebAssembly, only user programs emulated) running the user space of Raspberry Pi OS. Light enough that several should fit in one page.
- **Full-machine nodes** — [QEMU built for the browser](https://github.com/ktock/qemu-wasm) when you need the Raspberry Pi kernel and its boot process. Much slower and heavier.
- **Microcontroller nodes** — reuse existing emulators (AVR, RP2040, STM32).
- **One virtual bench** — network and wires (serial, GPIO, I2C) between all of them, and an AI agent that deploys, tests and injects faults.

Tabboard emulates a generic arm64 Linux computer on its light nodes, **not Raspberry Pi hardware**.

## Status
| | State |
|---|---|
| Raspberry Pi OS Lite boots with systemd on unkernel | Works under Node.js, without networking |
| `gpiozero` / `lgpio` | Import; there are no virtual pins yet |
| Raspberry Pi kernel in QEMU-wasm | The upstream online demo boots in headless Chromium |
| Our own QEMU-wasm build | Compiles; not yet run |
| Two Linux nodes in a browser page, with the MQTT demo and a pluggable cable | Works in headless Chromium; the page is a bare prototype |
| Two nodes on a virtual network (ping, TCP, MQTT, unplugging a port) | Works under Node.js |
| Internet for the nodes (apt, HTTPS) through a router on the virtual switch | Works under Node.js and in headless Chromium (via the server's Wisp relay) |
| Simulated GPIO (libgpiod, gpiozero LED/Button, edge events) and I2C (i2c-tools, smbus2) | Works with the Tabboard kernel |
| Virtual parts driven by the bench (TMP102 sensor, relay, LED, button), test steps and checks on them | Works under Node.js and in headless Chromium (`projects/fan-control`) |
| Workbench page with tests, timeline, frames and an AI agent | Works in headless Chromium |
| Four nodes in one page | Works in headless Chromium: 192 MB each, ready in 92 s, about 2.5 GB of browser memory |
| SPI, microcontroller nodes | Not yet |

Measurements and their limits: [docs/RESULTS.zh-CN.md](docs/RESULTS.zh-CN.md) (Chinese).

## Try the Linux node (command line)
Needs Linux x86-64, Node.js 24, `curl`, `xz`, `sfdisk`, root for one step, an [unkernel](https://github.com/pithings/unkernel) checkout at commit `fd204d3`, and a kernel built with the [Tabdroid](https://github.com/zxyty/tabdroid) patches (its release asset `tabdroid-kernel-v0.1.0.wasm`).

```sh
scripts/pi-image.sh        # downloads Raspberry Pi OS Lite (about 550 MB), extracts the root file system
sudo scripts/pi-prepare.sh # makes out/rpios-node.ext4 (TRIM=0 keeps every service)
UNKERNEL=/path/to/unkernel KERNEL=/path/to/tabdroid-kernel-v0.1.0.wasm scripts/pi-boot.sh
```

It prints a boot report from inside the system. The image is opened in snapshot mode and is not modified.

## Two nodes on a virtual switch
`net/switch.mjs` is a small learning Ethernet switch; each port is an unkernel network device, so unkernel needs no changes.

```sh
export UNKERNEL=/path/to/unkernel KERNEL=/path/to/tabdroid-kernel-v0.1.0.wasm
node net/two-nodes.mjs                        # two busybox nodes: ping, 4 MiB over TCP, unplug a port
IMG=out/rpios-node.ext4 node net/pi-mqtt.mjs  # two Raspberry Pi OS nodes: a sensor publishes MQTT to a gateway
```

The MQTT broker in `examples/mqtt` is a minimal demo written with the Python standard library (QoS 0); it has not been tested against other MQTT software. The nodes have no route to the internet.

`pi-prepare.sh` logs root in on the node's virtual console so that scripts can drive it (`CONSOLE_LOGIN=0` turns that off).

## In the browser
Needs Chrome or Edge 137 or later, and the node image from the steps above.

```sh
(cd web && npm install)
KERNEL=/path/to/tabdroid-kernel-v0.1.0.wasm IMG=out/rpios-node.ext4 node web/serve.mjs   # http://127.0.0.1:8770/
```

The server listens on localhost only (use `ssh -L 8770:127.0.0.1:8770` for a remote machine). The disk is read on demand over HTTP, so a slow link makes booting slow. Each node runs in its own Web Worker; the switch runs in the page. `web/test.mjs` runs the whole check in headless Chromium.

## QEMU in the browser
`qemu/build.sh` builds `qemu-system-aarch64` with Docker. `qemu/measure.mjs` opens a QEMU-wasm page in headless Chromium and records boot time, memory and a few workloads.

## License
Our scripts and documents: MIT. `qemu/qemu-wasm.patch` modifies qemu-wasm and follows its license. No system images or kernels are distributed here.

Not affiliated with Raspberry Pi Ltd. Raspberry Pi is a trademark of Raspberry Pi Ltd.
