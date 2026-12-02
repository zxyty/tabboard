# Tabboard: what works

Status (all measured; setups in [docs/RESULTS.zh-CN.md](RESULTS.zh-CN.md))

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
