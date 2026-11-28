"""Sensing node: air temperature (TMP102) and soil moisture (capacitive probe on an ADS1115 ADC), both on I2C.

(Written by the bench's AI assistant during an end-to-end run, after it saw reading #5 lost while the broker
restarted; kept as it wrote it. The original sensor/app.py publishes without tracking PUBACKs.)

Publishes a reading every 2 seconds to greenhouse/zone1/telemetry over MQTT (paho-mqtt, QoS 1).
Readings are queued and only dropped from the queue once the broker has acknowledged them
(PUBACK), so a broker restart or a short network outage does not lose a reading.
On a Raspberry Pi the same code runs with BUS = 1.
"""
import json
import time

import paho.mqtt.client as mqtt
from smbus2 import SMBus

BUS = 0
TMP102, ADS1115 = 0x48, 0x49
BROKER = '10.9.0.1'
TOPIC = 'greenhouse/zone1/telemetry'
PERIOD = 2.0
DRY_V, WET_V = 2.8, 1.2      # probe calibration: output voltage in dry air and in water

pending = {}                 # seq -> payload published but not yet acknowledged
inflight = {}                # mid -> seq of the publish currently waiting for its PUBACK


def swap16(word):
    return ((word & 0xFF) << 8) | (word >> 8)    # both chips send the high byte first


def air_celsius(bus):
    raw = swap16(bus.read_word_data(TMP102, 0x00)) >> 4
    if raw & 0x800:
        raw -= 1 << 12
    return raw * 0.0625


def soil_percent(bus):
    raw = swap16(bus.read_word_data(ADS1115, 0x00))   # conversion register, single-shot result of AIN0
    if raw & 0x8000:
        raw -= 1 << 16
    volts = raw * 4.096 / 32768                       # PGA ±4.096 V
    return max(0.0, min(100.0, (DRY_V - volts) / (DRY_V - WET_V) * 100))


def send(client, seq):
    info = client.publish(TOPIC, pending[seq], qos=1)
    inflight[info.mid] = seq


def on_publish(client, userdata, mid, reason, properties):
    seq = inflight.pop(mid, None)
    if seq is not None:
        pending.pop(seq, None)


def on_connect(client, userdata, flags, reason, properties):
    print('connected to broker', reason, flush=True)
    # re-send anything the broker never acknowledged (e.g. lost with a broker restart)
    for seq in sorted(pending):
        send(client, seq)
        print('republished', seq, flush=True)


def main():
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id='sensor-zone1')
    client.on_publish, client.on_connect = on_publish, on_connect
    client.connect_async(BROKER, 1883, keepalive=30)   # keeps retrying in the background if the broker isn't up yet
    client.loop_start()
    seq = 0
    with SMBus(BUS) as bus:
        while True:
            seq += 1
            reading = {'seq': seq, 'zone': 'zone1', 'temp_c': round(air_celsius(bus), 2),
                       'soil_pct': round(soil_percent(bus), 1), 'ts': round(time.time(), 1)}
            pending[seq] = json.dumps(reading)
            if client.is_connected():
                send(client, seq)
            else:
                print('broker not connected, queued', seq, flush=True)
            print('published', reading, flush=True)
            time.sleep(PERIOD)


if __name__ == '__main__':
    main()
