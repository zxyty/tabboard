# Tabboard

**An IoT development and test bench in a browser tab**: Raspberry Pi OS nodes and microcontrollers wired together on a virtual bench, where you write code, deploy it, inject faults and run tests, without the hardware.

[中文说明](README.zh-CN.md)

<p align="center"><img src="docs/images/field.png" alt="The frost-guard project page: on the left a table of promises against scenarios, four of each, broken cells in red; in the middle the 3D site, a polytunnel at night with the irrigation pipe, the probe and the control cabinet; below, this run's pipe temperature curve, the probe's screen and the heater relay; on the right the list of frames" width="900"><br>
<sub>Frost guard, the “thermocouple came loose” scenario: the original code never switches the heater on, the pipe falls to −4.1 °C and the promise “the pipe never freezes overnight” is broken. The table on the left is promises × scenarios; the picture on the probe's screen is the frame main.py on the Pico drew. The page text is Chinese.</sub></p>

<p align="center"><img src="docs/images/bench.png" alt="The Tabboard page: device cards on the left, the code editor in the middle, the 3D bench and the AI assistant on the right; the timeline at the bottom shows readings #3 to #8 missing during the cloud outage" width="900"><br>
<sub>The 4-node smart greenhouse running its 20 s cloud-outage test: the original code loses the 6 readings sent during the outage (#3–#8).</sub></p>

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
Five projects come with the repository, from one node with a sensor and a relay up to a four-node greenhouse and a Pico field probe talking to a Raspberry Pi gateway. Three of them have a problem planted in the original code for you (or the AI assistant) to find with the tests. What each one is, and how to write your own: [docs/PROJECTS.md](docs/PROJECTS.md).

## Status
Early. Raspberry Pi OS boots on the WebAssembly kernel in Node.js and in the browser, Pico nodes run the real MicroPython firmware, and both example systems pass their tests once fixed. What has been measured, item by item: [docs/STATUS.md](docs/STATUS.md).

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
