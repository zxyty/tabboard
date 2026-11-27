# Tabboard

**一个浏览器标签页里的开发板实验台**：把几台 Linux 节点和单片机连在一起，不用实物就能开发和测试物联网系统。

[English](README.md)

> **早期实验阶段。** 有了第一版页面，能在一个标签页里跑两个 Linux 节点；下面设想的大部分还没做。请先看“现状”。

<p align="center"><img src="docs/images/lab.png" alt="一个浏览器标签页里的两个树莓派系统节点：传感器节点发出 5 条 MQTT 数据，网关节点全部收到" width="860"></p>

## 设想
- **Linux 节点**：用 [unkernel](https://github.com/pithings/unkernel)（Linux 内核编译成 WebAssembly，只模拟应用程序）运行树莓派系统的软件。足够轻，预期一页能放几台。
- **整机节点**：需要树莓派内核和启动过程时，用[浏览器版 QEMU](https://github.com/ktock/qemu-wasm)。慢得多，占用也大得多。
- **单片机节点**：复用现成模拟器（AVR、RP2040、STM32）。
- **一张虚拟实验台**：节点之间有网络和连线（串口、GPIO、I2C），由 AI 代理部署、测试、制造故障。

轻量节点模拟的是通用 arm64 Linux 电脑，**不是树莓派硬件**。

## 现状
| | 情况 |
|---|---|
| 树莓派系统 Lite 版在 unkernel 上用 systemd 开机 | 在 Node.js 下可以，没开网络 |
| `gpiozero` / `lgpio` | 能导入；还没有虚拟引脚 |
| QEMU 网页版运行树莓派内核 | 上游的在线示例能在无头 Chromium 里开机 |
| 我们自己编的 QEMU 网页版 | 能编译，还没运行过 |
| 浏览器页面里两个 Linux 节点，带 MQTT 演示和可插拔的网线 | 在无头 Chromium 里可以；页面只是功能原型 |
| 两个节点接虚拟网络（ping、TCP、MQTT、拔网线） | 在 Node.js 下可以 |
| 节点上外网（apt、HTTPS），经虚拟交换机上的路由器 | Node.js 下和无头 Chromium 里都可以（浏览器经服务端 Wisp 中转） |
| 模拟 GPIO（libgpiod、gpiozero 的 LED/Button、边沿事件）和 I2C（i2c-tools、smbus2） | 用 Tabboard 内核可以 |
| 工作台驱动的虚拟元件（TMP102 温度传感器、继电器、LED、按钮），测试步骤和断言都能用它们 | Node.js 下和无头 Chromium 里都可以（`projects/fan-control`） |
| 工作台页面：测试、时间轴、报文、AI 代理 | 无头 Chromium 里可以 |
| 一页四个节点 | 无头 Chromium 里可以：每个 192MB，92 秒全部就绪，浏览器约占 2.5GB |
| SPI、单片机节点 | 还没有 |

测量数据和它的局限见 [docs/RESULTS.zh-CN.md](docs/RESULTS.zh-CN.md)。

## 试一下 Linux 节点（命令行）
需要 x86-64 Linux、Node.js 24、`curl`、`xz`、`sfdisk`，其中一步要 root；还需要提交 `fd204d3` 的 [unkernel](https://github.com/pithings/unkernel) 源码，以及打了 [Tabdroid](https://github.com/zxyty/tabdroid) 补丁的内核（可用它发布页的 `tabdroid-kernel-v0.1.0.wasm`）。

```sh
scripts/pi-image.sh        # 下载树莓派系统 Lite 版（约 550MB），取出系统分区
sudo scripts/pi-prepare.sh # 生成 out/rpios-node.ext4（TRIM=0 保留全部服务）
UNKERNEL=/path/to/unkernel KERNEL=/path/to/tabdroid-kernel-v0.1.0.wasm scripts/pi-boot.sh
```

脚本会打印系统内部给出的开机报告。镜像以快照方式打开，不会被改动。

## 两个节点接虚拟交换机
`net/switch.mjs` 是一个小型的学习式以太网交换机，每个端口就是一个 unkernel 网络设备，所以不用改 unkernel。

```sh
export UNKERNEL=/path/to/unkernel KERNEL=/path/to/tabdroid-kernel-v0.1.0.wasm
node net/two-nodes.mjs                        # 两个 busybox 节点：ping、TCP 传 4MB、拔掉一个端口
IMG=out/rpios-node.ext4 node net/pi-mqtt.mjs  # 两个树莓派系统节点：传感器节点用 MQTT 把数据发给网关节点
```

`examples/mqtt` 里的 MQTT 服务端是只用 Python 标准库写的演示版（QoS 0），没有和其他 MQTT 软件对接测试过。节点目前上不了外网。

`pi-prepare.sh` 让节点的虚拟控制台自动以 root 登录，方便脚本操作（`CONSOLE_LOGIN=0` 可关闭）。

## 在浏览器里运行
需要 Chrome 或 Edge 137 以上，以及上面步骤做出的节点镜像。

```sh
(cd web && npm install)
KERNEL=/path/to/tabdroid-kernel-v0.1.0.wasm IMG=out/rpios-node.ext4 node web/serve.mjs   # http://127.0.0.1:8770/
```

服务只监听本机（远程机器用 `ssh -L 8770:127.0.0.1:8770` 转发）。磁盘通过 HTTP 按需读取，网络慢时开机会很慢。每个节点跑在自己的 Web Worker 里，交换机跑在页面里。`web/test.mjs` 在无头 Chromium 里走完整套检查。

## 浏览器版 QEMU
`qemu/build.sh` 用 Docker 编译 `qemu-system-aarch64`。`qemu/measure.mjs` 在无头 Chromium 里打开 QEMU 网页，记录开机时间、内存和几项负载。

## 许可
我们的脚本和文档是 MIT。`qemu/qemu-wasm.patch` 修改的是 qemu-wasm，沿用它的许可。仓库不分发任何系统镜像和内核。

本项目与 Raspberry Pi Ltd 无关联。Raspberry Pi 是 Raspberry Pi Ltd 的商标。
