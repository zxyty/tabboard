# Tabboard

**浏览器标签页里的物联网开发测试台**：几台树莓派系统节点和单片机连在一张虚拟实验台上，写代码、部署、注入故障、跑测试，不用实物。

[English](README.md)

<p align="center"><img src="docs/images/field.png" alt="管道防冻项目的页面：左边是承诺和情景的对照表，四条承诺、四个情景，打破的格子是红的；中间是 3D 现场，夜里的大棚、灌溉管、探头和控制柜；下方是这次运行的管温曲线、探头屏幕和加热带继电器；右边是报文列表" width="900"><br>
<sub>管道防冻，“热电偶松了”这个情景：原始代码没开加热带，管道降到 −4.1°C，“管道整夜不结冰”被打破。左边的表是承诺 × 情景；探头屏幕上的画面是 Pico 上的 main.py 画的那一帧。无头 Chromium（没有显卡，软件渲染），页面截图未经修改。</sub></p>

<p align="center"><img src="docs/images/bench.png" alt="Tabboard 页面：左边是设备卡片，中间是代码编辑器，右边是 3D 实验台和 AI 助手，下方的时间轴显示云端断网期间 #3 到 #8 条读数没有到达" width="900"><br>
<sub>智慧温室 4 个节点跑“云端断网 20 秒”测试，原始代码丢了断网期间的 6 条读数（#3–#8）。无头 Chromium，8 核云主机，页面截图未经修改。</sub></p>

## 能做什么
- **Linux 节点**：树莓派系统（Debian trixie）的用户空间，跑在编译成 WebAssembly 的 Linux 内核上（[unkernel](https://github.com/pithings/unkernel)）。能 `apt install`、跑 Python、Mosquitto、systemd 服务。
- **单片机节点**：Raspberry Pi Pico（RP2040），跑**真正的 MicroPython 固件**（[rp2040js](https://github.com/wokwi/rp2040js) 模拟芯片）。`main.py` 复位后自动运行，终端里可以直接执行 MicroPython。
- **虚拟板子和元件**：Linux 节点有按树莓派 4 排布的 GPIO（gpio-sim）、I2C（i2c-stub）和串口 `/dev/ttyTB0`；Pico 有 GPIO、ADC、I2C、SPI、UART。元件（TMP102 温度、ADS1115/ADC 湿度探头、MAX31855 热电偶、继电器、LED、按钮）挂在板子上，测试可以设置输入、检查输出。
- **网络**：Linux 节点接在虚拟交换机上（可拔网线、丢包、延迟），经路由器上外网；Pico 用串口线接到某台 Linux 节点。
- **测试**：一个测试按时间表启动程序、注入故障（断网、重启服务、串口干扰、传感器断线），检查数据到没到、继电器动没动。页面里点着跑，CI 里用命令行跑，结果一样。
- **承诺 × 情景**：项目里写明系统必须做到的事（管道整夜不结冰、坏数据不能让网关停、读数一条不少……），每个情景跑完逐条打勾。被打破的承诺有一条证据链：从情景对设备做了什么，到哪台设备的哪条消息、哪行日志，再到后果，按时间一环一环列出来，数据取自台子的记录。
- **现场视图**：管道防冻项目是一个 3D 现场（夜里的大棚、灌溉管和伴热带、探头、控制柜），探头和网关屏幕上显示的是设备程序自己画的画面；拖时间轴可以回到这次运行的任意一刻。场景用的夜空和土壤贴图不在仓库里，`scripts/get-assets.sh` 会取回来（Poly Haven，CC0），没有也能跑。
- **录下来回放**：命令行加 `--record 文件`，把每个情景的事件、报文、屏幕画面、日志和证据链录成一个文件；页面打开 `web/index.html?project=…&runs=这个文件的地址`，不用开机就能回放。
- **AI 助手**：读代码、看报文和日志、改代码、部署并重跑测试；改动在编辑器里以差异显示，由你逐处接受或撤销。它不能改测试。

轻量节点模拟的是通用 arm64 Linux 电脑加虚拟外设，**不是树莓派硬件**：没有真实的无线、时序和模拟噪声。

## 示例项目
| 项目 | 内容 | 预留的问题 |
|---|---|---|
| `smart-greenhouse` 智慧温室 | 4 个节点：传感节点（I2C 温湿度）→ MQTT → 网关（Mosquitto + 规则 + SQLite）→ 执行节点（风扇、浇水阀继电器），网关再上报云端 | 云端断网 20 秒，期间的读数丢了（要做断网缓存补传） |
| `frost-guard` 管道防冻 | Pico 田间探头（I2C 气温、ADC 土壤湿度、SPI 热电偶）每秒经串口发给树莓派网关；管道快结冰时网关让 Pico 打开加热带 | 串口上一段乱码就让网关崩掉；热电偶断线时不开加热 |
| `fan-control` 温控风扇 | 1 个节点：TMP102 + 继电器 | — |
| `mesh4` | 4 个节点互 ping、上外网，看一页能放多少节点 | — |
| `greenhouse` | 最早的两节点 MQTT 示例 | 网关重启后读数丢失 |

下面两张图是页面改版之前截的（布局已经不同，功能还在）。

`examples/solutions/` 里有修好的版本，CI 里用 `--use` 替换进去验证。其中 `smart-greenhouse-sensor.py` 是 AI 助手在一次完整演练里自己发现并写的（broker 重启时偶发丢一条读数）。

<p align="center"><img src="docs/images/ai-review.png" alt="AI 助手修好管道防冻的两个问题后：编辑器里逐处显示它对 gw.py 的改动，每处都有接受和撤销按钮；右边是它的说明和实际跑出来的测试结果；下方时间轴是“结冰风险开加热”：管温 1.5°C 时加热带开，回到 8°C 后关" width="900"><br>
<sub>AI 助手修完管道防冻的两个问题以后：对网关的 6 处改动在编辑器里逐处等人审阅，四个测试全部通过，测试文件和 Pico 代码没动。无头 Chromium，模型 deepseek-chat。</sub></p>

<p align="center"><img src="docs/images/pico.png" alt="管道防冻项目：一块树莓派和一块面包板上的 Pico 由黄色串口线相连；Pico 卡片上有 I2C、ADC、SPI 元件和模拟速度；时间轴上串口干扰之后网关再没收到 #3 到 #10" width="900"><br>
<sub>管道防冻：Pico（真 MicroPython 固件）经串口接树莓派网关，原始网关被一行乱码打崩，之后的 #3–#10 都没记下。Pico 卡片上的“速度 ×0.27”是模拟芯片相对真实时间的速度（主机同时跑着别的测试）。无头 Chromium，8 核云主机。</sub></p>

## 现状（都是实测，环境见 [docs/RESULTS.zh-CN.md](docs/RESULTS.zh-CN.md)）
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

## 用起来
需要 x86-64 Linux、Node.js 24、`curl`、`xz`、`sfdisk`，有一步要 root。

**1. 内核**：先编出 [Tabdroid](https://github.com/zxyty/tabdroid) 的内核工具链，再加上 Tabboard 的 GPIO/I2C 补丁：

```sh
TABDROID=/path/to/tabdroid kernel/build.sh      # -> out/tabboard-kernel.wasm（第一次要从源码编 LLVM，比较久）
```

**2. 节点镜像和 Pico 固件**：

```sh
scripts/pi-image.sh          # 下载树莓派系统 Lite（约 550MB），取出系统分区
sudo scripts/pi-prepare.sh   # -> out/rpios-node.ext4：装上虚拟板子、外设守护进程、自动登录
scripts/get-pico.sh          # -> out/pico/：MicroPython 固件（micropython.org）和 RP2040 启动 ROM，校验哈希
```

**3. 浏览器里打开**（Chrome 或 Edge 137 以上）：

```sh
(cd web && npm install)
KERNEL=out/tabboard-kernel.wasm node web/serve.mjs     # http://127.0.0.1:8770/
```

服务只监听本机，远程机器用 `ssh -L 8770:127.0.0.1:8770` 转发。AI 助手需要服务器上有 `~/.deepseek.key`（DeepSeek 的 API 密钥，只留在服务端）；没有也能用其他功能。

**4. 命令行 / CI**：

```sh
export UNKERNEL=/path/to/unkernel KERNEL=out/tabboard-kernel.wasm IMG=out/rpios-node.ext4
node lab/cli.mjs projects/frost-guard                                        # 跑全部测试，全过才返回 0
node lab/cli.mjs projects/frost-guard --use gateway/gw.py=examples/solutions/frost-guard-gw.py
node lab/picotest.mjs                                                        # Pico 外设自检
```

`unkernel` 要用提交 `fd204d3` 的源码。

## 项目怎么写
一个项目是一个目录：`project.json` 说明节点、元件和测试，代码和测试文件放在旁边。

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

测试是一串定时步骤加断言：

```jsonc
{
  "ready": { "serial": "probe" },          // 从探头发出第一条数据开始计时
  "steps": [
    { "at": 0, "start": "gateway" },
    { "at": 0, "start": "probe", "after": { "node": "gateway", "log": "listening on" } },
    { "at": 3, "part": "pipe", "value": 1.5 },
    { "at": 6, "serial": "probe", "inject": "~garbage~\n" }   // 也可以 link/down、exec、restart
  ],
  "expect": [{ "part": "heater", "value": 1, "between": [3, 9] },
             { "node": "gateway", "file": "/var/lib/frost/readings.jsonl", "seq": [1, 12] }]
}
```

## 目录
- `web/`：页面（`app.js`、3D 场景 `scene.js`、编辑器）、服务端 `serve.mjs`、AI 代理 `agentd.mjs`、外网中转 `wisp-server.mjs`
- `lab/`：实验台（`bench.mjs`）、元件（`parts.mjs`）、Pico 节点（`pico.mjs`）、命令行（`cli.mjs`）
- `net/`：虚拟交换机、路由器、报文解析、节点控制台
- `guest/`：装进节点镜像的虚拟板子脚本和外设守护进程
- `kernel/`：内核补丁和配置
- `projects/`、`examples/solutions/`：示例项目和修好的版本

## 相关项目
- [Tabkit](https://github.com/zxyty/tabkit)：同一个想法里面向初学者的那一半。浏览器里的电子入门实验台：3D 面包板，跑真的 Arduino 和 ESP32 固件，111 课、15 个项目，零基础可学。Tabkit 教的是一块板子和它周围的电路；Tabboard 测的是几个节点组成的系统。
- [Tabdroid](https://github.com/zxyty/tabdroid)：Tabboard 的 Linux 节点用它的内核工具链构建。

## 许可
我们的代码和文档是 MIT。仓库不分发系统镜像、内核和固件：`scripts/get-pico.sh` 从官方地址下载 MicroPython（MIT）和 RP2040 启动 ROM（BSD-3-Clause，来自 raspberrypi/pico-bootrom，经 rp2040js 仓库）。`qemu/qemu-wasm.patch` 沿用 qemu-wasm 的许可。

本项目与 Raspberry Pi Ltd 无关联。Raspberry Pi 是 Raspberry Pi Ltd 的商标。
