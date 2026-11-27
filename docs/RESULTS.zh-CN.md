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

## 节点上外网（2026-11-28）
交换机上加了路由器端口 10.9.0.254（`net/router.mjs`）：每个节点一个 unkernel 自带的 NetStack（用户态 NAT），改成本网段地址，节点把它当默认网关和 DNS。路由器的帧也经过交换机，能抓到，也能断开。
- Node.js 下（直连本机网络）：DNS 正常；`apt-get update` 27.5MB 用 25 秒；单个 9.6MB 文件 1.36MB/s；`apt-get install` i2c-tools 约 52 秒（含 update）。
- 浏览器里（无头 Chromium，经 `web/wisp-server.mjs` 中转）：DNS 返回 198.18.x.x 占位地址（Wisp 由服务端解析）；HTTPS 到 pypi.org 返回 200；`apt-get update` 加装 mosquitto-clients 共 77 秒。
- 中转只放行公网 IPv4，拒绝本机、内网、链路本地、运营商 NAT 段和 25 端口；节点连服务器自己的工作台服务被拒绝（实测）。
- 系统里没有 pip（`apt install python3-pip` 可装）。只支持 TCP 和 DNS：UDP（如 NTP）、到外网的 ping 不通。
- 踩过的坑：节点镜像开机后 apt 的定时更新会占住包锁，已在 `pi-prepare.sh` 里关掉；测试框架往控制台写的结束标记会被 apt 当输入吃掉，看起来像卡死，命令现在从 /dev/null 读输入。

## 模拟 GPIO 和 I2C（2026-11-28，Node.js 下）
内核 = Tabdroid 内核 + `kernel/iot.config` + `kernel/tabboard-kernel.patch`（中断号上限 32→160 并让动态分配避开宿主中断号；i2c-stub 允许编进内核）。开机由 `guest/board.sh` 建 28 脚 GPIO 芯片（GPIO0–27），并在 /proc/cpuinfo 里写明“Tabboard 虚拟板，树莓派 4 引脚排列”。
| 测试 | 结果 |
|---|---|
| libgpiod：程序把 GPIO17 置高，宿主读 sysfs | 1 |
| 边沿事件：宿主拉高再拉低 GPIO22，`gpiomon` | rising、falling 两个事件；中断号 32，内核日志 0 条警告 |
| gpiozero（默认 LGPIOFactory）LED、Button | LED 开关宿主读到 1/0；宿主拉高/拉低，Button.is_pressed 为 True/False |
| I2C：i2c-stub 在 0x48 | `i2cdetect` 看到 48；`i2cset`/`i2cget` 和 smbus2 读回 0x1a20 |
i2c-stub 只是一组可读写的寄存器，不会自己产生读数；读数由工作台写进去（见“虚拟元件”）。`kernel/build.sh` 整理后的构建流程没有从头跑过。

## 虚拟元件（2026-11-28）
节点里的 `tabboard-periphd`（`guest/periphd.py`，开机自启）经 vsock 端口 5600 连工作台：上报 28 根 GPIO 的变化，接收“拉高/拉低输入”和“写 I2C 寄存器”。工作台的 `lab/parts.mjs` 把项目里声明的元件映射上去：TMP102 按真实芯片的寄存器格式写温度（12 位、0.0625°C、高字节在前），继电器/LED 读输出，按钮驱动输入。
| 测试 | 结果 |
|---|---|
| Node.js 下逐项（`net/partstest.mjs`） | 守护进程开机 27.6s 连上；smbus2 读到 21.5°C，工作台改成 30.25°C 后读到 30.25°C；gpiozero 开关继电器，工作台收到两次变化；工作台按下按钮，gpiozero 读到 pressed |
| `projects/fan-control`（Node.js CLI） | 第 6 秒设 30°C，6.5 秒继电器开；第 14 秒设 24°C，14.5 秒关；两条断言通过 |
| 同一项目在无头 Chromium 里 | 通过；一个节点时浏览器峰值约 955MB |

## 一页四个节点（无头 Chromium）
`projects/mesh4`，每个节点 192MB：92 秒全部就绪；n1↔n4、n2→n3 互 ping 0% 丢包；n3 能解析外网域名；浏览器峰值约 2.5GB（8 核云主机，核数少的机器开机会更慢）。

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
虚拟 GPIO / I2C / SPI；寄存器层兼容；单片机节点；
用自己编的 QEMU 启动树莓派官方内核和系统盘（系统分区约 2.4GB，不能像示例那样整个预加载进页面）。
