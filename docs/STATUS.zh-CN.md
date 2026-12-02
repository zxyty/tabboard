# Tabboard 现在能做什么

现状（都是实测，环境见 [docs/RESULTS.zh-CN.md](RESULTS.zh-CN.md)）

| | 情况 |
|---|---|
| 树莓派系统 Lite 在 unkernel 上用 systemd 开机 | Node.js 下和无头 Chromium 里都可以 |
| 节点上外网（apt、pip、HTTPS） | 可以；浏览器里经服务端 Wisp 中转，只放行公网地址 |
| GPIO（libgpiod、gpiozero、边沿事件）、I2C（i2c-tools、smbus2）、串口 `/dev/ttyTB0`（pyserial） | 用 Tabboard 内核可以 |
| Pico 节点：MicroPython 1.29 开机、文件系统、GPIO、ADC、I2C（含 `scan()`）、SPI、UART | 可以（`lab/picotest.mjs` 13 项全过） |
| 智慧温室 4 节点：原始代码只有“云端断网”一个测试失败，换上修好的网关后全部通过 | 命令行可以 |
| 管道防冻（Pico + 树莓派）：原始代码“串口干扰”“热电偶断线”失败，换上修好的网关后全部通过 | 命令行可以 |
| 节点上装的软件包和改动保存在浏览器里（IndexedDB），刷新后还在，可一键重置 | 无头 Chromium 里可以 |
| 一页四个节点 | 无头 Chromium 里可以：每个 192MB，92 秒全部就绪，浏览器约 2.5GB |
| 整机模拟（QEMU 跑树莓派内核） | 只验证了上游在线示例 |
