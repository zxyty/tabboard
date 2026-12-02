# Tabboard

**An IoT development and test bench in a browser tab**: Raspberry Pi OS nodes and microcontrollers wired together on a virtual bench, where you write code, deploy it, inject faults and run tests, without the hardware.

[中文说明](README.zh-CN.md)

<p align="center"><img src="docs/images/field.png" alt="The frost-guard project page: on the left a table of promises against scenarios, four of each, broken cells in red; in the middle the 3D site, a polytunnel at night with the irrigation pipe, the probe and the control cabinet; below, this run's pipe temperature curve, the probe's screen and the heater relay; on the right the list of frames" width="900"><br>
<sub>Frost guard, the “thermocouple came loose” scenario: the original code never switches the heater on, the pipe falls to −4.1 °C and the promise “the pipe never freezes overnight” is broken. The table on the left is promises × scenarios; the picture on the probe's screen is the frame main.py on the Pico drew. Headless Chromium (no GPU, software rendering), unmodified page screenshot. The page text is Chinese.</sub></p>

<p align="center"><img src="docs/images/bench.png" alt="The Tabboard page: device cards on the left, the code editor in the middle, the 3D bench and the AI assistant on the right; the timeline at the bottom shows readings #3 to #8 missing during the cloud outage" width="900"><br>
<sub>The 4-node smart greenhouse running its 20 s cloud-outage test: the original code loses the 6 readings sent during the outage (#3–#8). Headless Chromium on an 8-core cloud server; unedited page screenshot.</sub></p>

## What it does
- **Linux nodes**: the user space of Raspberry Pi OS (Debian trixie) on a Linux kernel compiled to WebAssembly ([unkernel](https://github.com/pithings/unkernel)). `apt install`, Python, Mosquitto and systemd services work.
- **Microcontroller nodes**: a Raspberry Pi Pico (RP2040) running the **real MicroPython firmware**, the chip emulated by [rp2040js](https://github.com/wokwi/rp2040js). `main.py` runs after a reset, and the terminal runs MicroPython directly.
- **Virtual boards and parts**: Linux nodes have GPIO in the Raspberry Pi 4 layout (gpio-sim), I2C (i2c-stub) and a serial port `/dev/ttyTB0`; a Pico has GPIO, ADC, I2C, SPI and UART. Parts (TMP102 temperature, ADS1115/ADC moisture probes, MAX31855 thermocouple, relays, LEDs, buttons) sit on the boards; tests set inputs and check outputs.
- **Network**: Linux nodes hang off a virtual switch (unplug cables, add loss and delay) with a router to the internet; a Pico is wired by a serial cable to one of the Linux nodes.
- **Tests**: a test starts the apps on a schedule, injects faults (network outage, service restart, serial-line noise, a broken sensor) and checks what arrived and what the relays did. The same tests run by clicking in the page and from the command line in CI.
- **Promises × scenarios**: a project states what the system must do (the pipe never freezes overnight, bad data must not stop the gateway, no reading is lost…) and every scenario ticks each one off. A broken promise comes with an evidence chain: from what the scenario did to a device, through the message and the log line on each device, to the consequence, in time order, taken from what the bench recorded.
- **Site view**: the frost-guard project is a 3D site (a polytunnel at night, the pipe and its heat-trace cable, the probe, the control cabinet); the probe's and the gateway's screens show what the device programs drew, and the timeline takes you back to any moment of the run. The night sky and soil textures are not in the repository; `scripts/get-assets.sh` fetches them (Poly Haven, CC0) and the page works without them.
- **Record and replay**: with `--record FILE` the command line saves every scenario's events, frames, screen pictures, logs and evidence chains to one file; open `web/index.html?project=…&runs=URL-of-that-file` to replay it without booting anything.
- **AI assistant**: reads the code, frames and logs, edits code, deploys and reruns tests; its edits show as a diff in the editor for you to accept or undo, one by one. It cannot change the tests.

The light nodes emulate a generic arm64 Linux computer with virtual peripherals, **not Raspberry Pi hardware**: no real radio, electrical timing or analog noise.

## Example projects
| Project | What it is | The planted problem |
|---|---|---|
| `smart-greenhouse` | 4 nodes: a sensor node (I2C temperature and moisture) → MQTT → gateway (Mosquitto, rules, SQLite) → actuator node (fan and valve relays); the gateway forwards to the cloud | readings sent during a 20 s cloud outage are lost (needs store-and-forward) |
| `frost-guard` | a Pico field probe (I2C air temperature, ADC soil moisture, SPI thermocouple) reports over a serial line to a Raspberry Pi gateway, which tells the Pico to switch a pipe heater on before the pipe freezes | one burst of serial noise kills the gateway; a broken thermocouple leaves the heater off |
| `fan-control` | 1 node: TMP102 and a relay | — |
| `mesh4` | 4 nodes pinging each other and the internet: how many nodes fit in a page | — |
| `greenhouse` | the first two-node MQTT example | readings lost while the gateway restarts |

The two screenshots below were taken before the page was redesigned (the layout differs now; the features are still there).

`examples/solutions/` holds fixed versions; CI swaps them in with `--use`. `smart-greenhouse-sensor.py` among them was found and written by the AI assistant during an end-to-end run (a reading occasionally lost while the broker restarts).

<p align="center"><img src="docs/images/ai-review.png" alt="After the AI assistant fixed frost guard's two problems: its edits to gw.py shown change by change in the editor, each with accept and undo buttons; on the right, its explanation and the test results it got; the timeline shows the frost test, the heater switching on at 1.5 °C and off again at 8 °C" width="900"><br>
<sub>After the AI assistant fixed frost guard's two problems: its 6 edits to the gateway wait in the editor for review, all four tests pass, the tests and the Pico code are untouched. Headless Chromium, model deepseek-chat.</sub></p>

<p align="center"><img src="docs/images/pico.png" alt="The frost-guard project: a Raspberry Pi and a Pico on a breadboard joined by a yellow serial cable; the Pico card lists its I2C, ADC and SPI parts and its emulation speed; on the timeline, after the serial noise the gateway records none of #3 to #10" width="900"><br>
<sub>Frost guard: a Pico (the real MicroPython firmware) on a serial line to a Raspberry Pi gateway. One line of noise kills the original gateway, and #3–#10 are never recorded. "速度 ×0.27" on the Pico card is the emulated chip's speed against real time (other tests were running on the host). Headless Chromium on an 8-core cloud server.</sub></p>

## Status (all measured; setups in [docs/RESULTS.zh-CN.md](docs/RESULTS.zh-CN.md))
| | State |
|---|---|
| Raspberry Pi OS Lite boots with systemd on unkernel | works in Node.js and headless Chromium |
| Nodes on the internet (apt, pip, HTTPS) | works; in the browser through the server's Wisp relay, public addresses only |
| GPIO (libgpiod, gpiozero, edge events), I2C (i2c-tools, smbus2), serial `/dev/ttyTB0` (pyserial) | works with the Tabboard kernel |
| Pico nodes: MicroPython 1.29 boots; filesystem, GPIO, ADC, I2C (including `scan()`), SPI, UART | works (`lab/picotest.mjs`, 13 of 13 checks) |
| Smart greenhouse, 4 nodes: the original code fails only the cloud-outage test; with the fixed gateway every test passes | works from the command line |
| Frost guard (Pico + Pi): the original code fails the serial-noise and loose-thermocouple scenarios; with the fixed gateway every test passes | works from the command line |
| Installed packages and changes on the nodes kept in the browser (IndexedDB) across reloads, with a reset | works in headless Chromium |
| Four nodes in one page | works in headless Chromium: 192 MB each, all ready in 92 s, about 2.5 GB for the browser |
| Full-machine emulation (QEMU running the Raspberry Pi kernel) | only the upstream online demo was checked |

## Getting started
You need x86-64 Linux, Node.js 24, `curl`, `xz` and `sfdisk`; one step needs root.

**1. Kernel**: build the [Tabdroid](https://github.com/zxyty/tabdroid) kernel toolchain, then add Tabboard's GPIO/I2C patch:

```sh
TABDROID=/path/to/tabdroid kernel/build.sh      # -> out/tabboard-kernel.wasm (the first build compiles LLVM: slow)
```

**2. Node image and Pico firmware**:

```sh
scripts/pi-image.sh          # download Raspberry Pi OS Lite (about 550 MB), extract the root partition
sudo scripts/pi-prepare.sh   # -> out/rpios-node.ext4: virtual board, peripheral daemon, console autologin
scripts/get-pico.sh          # -> out/pico/: MicroPython (micropython.org) and the RP2040 boot ROM, hashes checked
```

**3. In the browser** (Chrome or Edge 137 or later):

```sh
(cd web && npm install)
KERNEL=out/tabboard-kernel.wasm node web/serve.mjs     # http://127.0.0.1:8770/
```

The server listens on localhost only; for a remote machine use `ssh -L 8770:127.0.0.1:8770`. The AI assistant needs `~/.deepseek.key` (a DeepSeek API key, kept on the server); everything else works without it.

**4. Command line / CI**:

```sh
export UNKERNEL=/path/to/unkernel KERNEL=out/tabboard-kernel.wasm IMG=out/rpios-node.ext4
node lab/cli.mjs projects/frost-guard                                        # exit code 0 only if every test passed
node lab/cli.mjs projects/frost-guard --use gateway/gw.py=examples/solutions/frost-guard-gw.py
node lab/picotest.mjs                                                        # Pico peripheral self-test
```

`unkernel` must be the source at commit `fd204d3`.

## Writing a project
A project is a directory: `project.json` lists the nodes, parts and tests; code and tests sit next to it.

```jsonc
{
  "nodes": {
    "gateway": { "ip": "10.9.0.1", "packages": ["python3-serial"], "files": { "/opt/app/gw.py": "gateway/gw.py" },
                 "run": "python3 /opt/app/gw.py" },
    "probe":   { "kind": "pico", "uart": "gateway", "files": { "main.py": "probe/main.py" } }
  },
  "parts": [
    { "id": "pipe", "node": "probe", "type": "max31855", "bus": 0, "cs": 17, "value": 8 },
    { "id": "heater", "node": "probe", "type": "relay", "pin": 15 }
  ],
  "tests": ["tests/cold.json"]
}
```

A test is a schedule of steps and a set of expectations:

```jsonc
{
  "ready": { "serial": "probe" },          // the clock starts at the probe's first message
  "steps": [
    { "at": 0, "start": "gateway" },
    { "at": 0, "start": "probe", "after": { "node": "gateway", "log": "listening on" } },
    { "at": 3, "part": "pipe", "value": 1.5 },
    { "at": 6, "serial": "probe", "inject": "~garbage~\n" }   // also link/down, exec, restart
  ],
  "expect": [{ "part": "heater", "value": 1, "between": [3, 9] },
             { "node": "gateway", "file": "/var/lib/frost/readings.jsonl", "seq": [1, 12] }]
}
```

## Layout
- `web/`: the page (`app.js`, the 3D scene `scene.js`, the editor), the server `serve.mjs`, the AI agent `agentd.mjs`, the internet relay `wisp-server.mjs`
- `lab/`: the bench (`bench.mjs`), parts (`parts.mjs`), Pico nodes (`pico.mjs`), the command line (`cli.mjs`)
- `net/`: virtual switch, router, frame decoding, node console
- `guest/`: the virtual board scripts and peripheral daemon installed into the node image
- `kernel/`: kernel patch and options
- `projects/`, `examples/solutions/`: example projects and their fixed versions

## Related projects
- [Tabkit](https://github.com/zxyty/tabkit): the beginner's side of the same idea. An in-browser electronics bench for people starting from zero: a 3D breadboard, real Arduino and ESP32 firmware, 111 lessons and 15 projects (in Chinese). Tabkit teaches one board and the circuit around it; Tabboard is for testing a system of several nodes.
- [Tabdroid](https://github.com/zxyty/tabdroid): the kernel toolchain Tabboard's Linux nodes are built with.

## License
Our code and documents are MIT. The repository ships no OS image, kernel or firmware: `scripts/get-pico.sh` downloads MicroPython (MIT) and the RP2040 boot ROM (BSD-3-Clause, raspberrypi/pico-bootrom, via the rp2040js repository) from their official locations. `qemu/qemu-wasm.patch` follows qemu-wasm's license.

Not affiliated with Raspberry Pi Ltd. Raspberry Pi is a trademark of Raspberry Pi Ltd.
