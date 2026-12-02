# Tabboard 的示例项目，和怎么写自己的项目

## 示例项目
| 项目 | 内容 | 预留的问题 |
|---|---|---|
| `smart-greenhouse` 智慧温室 | 4 个节点：传感节点（I2C 温湿度）→ MQTT → 网关（Mosquitto + 规则 + SQLite）→ 执行节点（风扇、浇水阀继电器），网关再上报云端 | 云端断网 20 秒，期间的读数丢了（要做断网缓存补传） |
| `frost-guard` 管道防冻 | Pico 田间探头（I2C 气温、ADC 土壤湿度、SPI 热电偶）每秒经串口发给树莓派网关；管道快结冰时网关让 Pico 打开加热带 | 串口上一段乱码就让网关崩掉；热电偶断线时不开加热 |
| `fan-control` 温控风扇 | 1 个节点：TMP102 + 继电器 | — |
| `mesh4` | 4 个节点互 ping、上外网，看一页能放多少节点 | — |
| `greenhouse` | 最早的两节点 MQTT 示例 | 网关重启后读数丢失 |

下面两张图里的页面布局是改版之前的，功能还在。

`examples/solutions/` 里有修好的版本，CI 里用 `--use` 替换进去验证。其中 `smart-greenhouse-sensor.py` 是 AI 助手在一次完整演练里自己发现并写的（broker 重启时偶发丢一条读数）。

<p align="center"><img src="images/ai-review.png" alt="AI 助手修好管道防冻的两个问题后：编辑器里逐处显示它对 gw.py 的改动，每处都有接受和撤销按钮；右边是它的说明和实际跑出来的测试结果；下方时间轴是“结冰风险开加热”：管温 1.5°C 时加热带开，回到 8°C 后关" width="900"><br>
<sub>AI 助手修完管道防冻的两个问题以后：对网关的 6 处改动在编辑器里逐处等人审阅，四个测试全部通过，测试文件和 Pico 代码没动。</sub></p>

<p align="center"><img src="images/pico.png" alt="管道防冻项目：一块树莓派和一块面包板上的 Pico 由黄色串口线相连；Pico 卡片上有 I2C、ADC、SPI 元件和模拟速度；时间轴上串口干扰之后网关再没收到 #3 到 #10" width="900"><br>
<sub>管道防冻：Pico（真 MicroPython 固件）经串口接树莓派网关，原始网关被一行乱码打崩，之后的 #3–#10 都没记下。Pico 卡片上的“速度 ×0.27”是模拟芯片相对真实时间的速度（主机同时跑着别的测试）。</sub></p>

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
