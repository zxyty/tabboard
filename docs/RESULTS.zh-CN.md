# 实验结果

测试机：8 核 x86-64、15GB 内存的云主机，Ubuntu 24.04，Node.js 24，无头 Chromium 159。日期：2026-11-27。
下面的样本都很少（多数一到三次），只看量级。

## 树莓派系统软件跑在 unkernel 上（Node.js 下，没开网络）
系统：`2026-10-06-raspios-trixie-arm64-lite` 的根分区（Debian 13）。内核是打了 Tabdroid 补丁的 unkernel，**不是树莓派内核**。

| 项 | 结果 |
|---|---|
| 直接进 shell | Python 3.13.5 启动约 0.34s；`import gpiozero, lgpio` 约 1.2s（只说明库能装载，没有虚拟引脚） |
| 保留全部服务开机（只注释掉 fstab 里两行树莓派分区） | 约 150s 出登录提示，约 190s 启动流程结束；失败：nftables、rpi-eeprom-update、systemd-networkd-wait-online（它占约 2 分钟）、userconfig |
| 裁剪后（`scripts/pi-prepare.sh` 默认） | 内核时间约 40s 启动流程结束；失败的只剩 nftables；ssh、NetworkManager 等 15 到 16 个服务在运行（网络本身没测） |
| 内存，虚拟机 128MB | 系统内用约 79MB，**只剩约 35MB 可用**，跑稍大的程序会不够；主机端 node 进程 PSS 峰值约 390MB |
| 内存，虚拟机 256MB | 主机端约 490MB |

仓库脚本复现过一次（全新目录、Tabdroid v0.1.0 发布页的内核、128MB）：40.09s 启动流程结束，墙钟 42s，PSS 389MB。
主机内存是 Node 下的数字，浏览器里会不同，还没测。

## 两个节点组网（Node.js 下）
虚拟交换机 `net/switch.mjs` 接在 unkernel 公开的 `NetDevice` 接口上（`send()` 拿到虚拟机发出的帧，`Kernel.receiveFrame()` 送进另一台），unkernel 没有改动。静态 IP，没有外网。

| 测试（各一次） | 结果 |
|---|---|
| 两个 busybox 节点互 ping（各 4 包） | 全部收到，往返 0.2–2.2ms |
| TCP 传 4MB 随机数据 | 两边 sha256 一致（发送端计时不可信，没记速度） |
| 拔掉一个端口再插回 | 丢包 100% → 0% |
| 两个树莓派系统节点，各 256MB（节点内总内存 240MB，开机后可用约 155MB） | 启动流程结束于内核时间 44s / 43s，依次启动共 90s；ping 0% 丢包；传感器发 5 条 MQTT，网关按序收到 5 条；整个 node 进程 PSS 峰值约 750MB |
| 同上，各 128MB（总内存 114MB，可用约 30MB） | 49s / 46s，共 98s；MQTT 5 条全收到；PSS 峰值约 560MB |

更正：最早提交的版本写的是“各 256MB”和约 850MB，那次实际没限住内存。组网脚本把 SDK 参数 `memoryMiB` 错写成 `memory`，被忽略后用了默认的 2048MB。现在脚本会核对节点实际看到的内存，对不上就报错。上表是改正后重跑的数据。

踩过的坑：用 `systemd.debug_shell` 取得命令行时，系统一直停在 `initializing`（原因没细查），改成控制台自动登录后正常。

## 浏览器页面里的两个节点（无头 Chromium，通过 `web/serve.mjs`，本机访问）
节点各 256MB，各在一个 Web Worker 里并行启动。通过的几次运行：

| 项 | 结果 |
|---|---|
| 点启动到两个节点都就绪 | 55 / 58 / 56s（节点内核时间约 47–51s） |
| MQTT 演示 | 5 条全收到；拔网线 ping 丢包 100%，插回 0%，再跑一次仍 5 条 |
| 浏览器内存峰值（整个进程树 6 个进程的 PSS） | 约 1.37–1.38GB |
| 375px 宽 | 没有横向溢出 |

第一次测到的“45MB”是统计错误（只算到了带启动参数的进程），已改成按进程树统计。
没测：真人在桌面浏览器里使用、经慢网络访问（开机要从磁盘读多少数据还没量）、长时间运行、两个以上节点。

## QEMU 网页版在线示例（无头 Chromium，跑两次）
`ktock.github.io/qemu-wasm-demo/raspi3ap.html`：树莓派内核 6.1.21-v8 + BusyBox，示例参数 `-nic none`、512MB、4 核。
到命令行 55s / 57s；认出 Raspberry Pi 3 Model B+；有 `/dev/gpiochip0`、`1`，没有 i2c、spidev 节点；浏览器进程 PSS 峰值约 2.0GB（编译参数预留 2300MB）。

## 同一组负载
| 负载 | QEMU 示例（浏览器，两次） | unkernel 自带基础系统（Node，三轮） | 本机（三轮） |
|---|---|---|---|
| 10 万次 shell 循环 | 38.0 / 39.7s | 3.57–3.65s | 约 0.10s |
| 32MB 算 sha256 | 13.5 / 7.3s | 0.56s | 约 0.02–0.03s |
| 启动 200 次小程序 | 19.8 / 14.7s | 0.12s | 约 0.05–0.06s |

- 启动进程那一项复核过：unkernel 和本机每轮 `/proc/stat` 都多出 204 个进程，是真的启动了。
- 大致倍数（QEMU 比 unkernel 慢）：循环约 11 倍，哈希约 13–24 倍，启动进程约 120–165 倍。
- 两边内核、BusyBox 版本、宿主（浏览器 / Node）都不同；QEMU 示例默认单线程执行（`tcg`，没开多线程）。不能当作调优后的结论。
- 树莓派系统在 unkernel 上（各一次）：dash 循环 2.5s，busybox 循环 3.3s，sha256 0.20s，启动 200 次 `/bin/true` 0.28s。

## QEMU 网页版自己编译
`qemu/build.sh`（qemu-wasm 提交 0ef7b4e）在云主机上编译成功过一次，主文件约 66MB。相对上游改了：zlib 下载地址换到作者的 GitHub 发布页（zlib.net 上 1.3.1 已撤下）、用 BuildKit、源码目录挂成可写。
`build.sh` 这个整理过的版本本身没有重新跑过。**编出来的 QEMU 还没在浏览器里运行过。**

## 还没验证
节点上外网和 `apt install`；虚拟 GPIO / I2C / SPI；寄存器层兼容；单片机节点；
用自己编的 QEMU 启动树莓派官方内核和系统盘（系统分区约 2.4GB，不能像示例那样整个预加载进页面）。
