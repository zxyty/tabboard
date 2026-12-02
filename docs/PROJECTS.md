# Tabboard: example projects, and writing your own

## Example projects
| Project | What it is | The planted problem |
|---|---|---|
| `smart-greenhouse` | 4 nodes: a sensor node (I2C temperature and moisture) → MQTT → gateway (Mosquitto, rules, SQLite) → actuator node (fan and valve relays); the gateway forwards to the cloud | readings sent during a 20 s cloud outage are lost (needs store-and-forward) |
| `frost-guard` | a Pico field probe (I2C air temperature, ADC soil moisture, SPI thermocouple) reports over a serial line to a Raspberry Pi gateway, which tells the Pico to switch a pipe heater on before the pipe freezes | one burst of serial noise kills the gateway; a broken thermocouple leaves the heater off |
| `fan-control` | 1 node: TMP102 and a relay | — |
| `mesh4` | 4 nodes pinging each other and the internet: how many nodes fit in a page | — |
| `greenhouse` | the first two-node MQTT example | readings lost while the gateway restarts |

The page layout in the two pictures below is from before the redesign; the features are still there.

`examples/solutions/` holds fixed versions; CI swaps them in with `--use`. `smart-greenhouse-sensor.py` among them was found and written by the AI assistant during an end-to-end run (a reading occasionally lost while the broker restarts).

<p align="center"><img src="images/ai-review.png" alt="After the AI assistant fixed frost guard's two problems: its edits to gw.py shown change by change in the editor, each with accept and undo buttons; on the right, its explanation and the test results it got; the timeline shows the frost test, the heater switching on at 1.5 °C and off again at 8 °C" width="900"><br>
<sub>After the AI assistant fixed frost guard's two problems: its 6 edits to the gateway wait in the editor for review, all four tests pass, the tests and the Pico code are untouched.</sub></p>

<p align="center"><img src="images/pico.png" alt="The frost-guard project: a Raspberry Pi and a Pico on a breadboard joined by a yellow serial cable; the Pico card lists its I2C, ADC and SPI parts and its emulation speed; on the timeline, after the serial noise the gateway records none of #3 to #10" width="900"><br>
<sub>Frost guard: a Pico (the real MicroPython firmware) on a serial line to a Raspberry Pi gateway. One line of noise kills the original gateway, and #3–#10 are never recorded. "速度 ×0.27" on the Pico card is the emulated chip's speed against real time (other tests were running on the host).</sub></p>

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
