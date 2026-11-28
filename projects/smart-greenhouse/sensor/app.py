"""Sensing node: air temperature (TMP102) and soil moisture (capacitive probe on an ADS1115 ADC), both on I2C.

Publishes a reading every 2 seconds to greenhouse/zone1/telemetry over MQTT (paho-mqtt, QoS 1).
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


def main():
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id='sensor-zone1')
    client.connect_async(BROKER, 1883, keepalive=30)   # keeps retrying in the background if the broker isn't up yet
    client.loop_start()
    seq = 0
    with SMBus(BUS) as bus:
        while True:
            seq += 1
            reading = {'seq': seq, 'zone': 'zone1', 'temp_c': round(air_celsius(bus), 2),
                       'soil_pct': round(soil_percent(bus), 1), 'ts': round(time.time(), 1)}
            client.publish(TOPIC, json.dumps(reading), qos=1)
            print('published', reading, flush=True)
            time.sleep(PERIOD)


if __name__ == '__main__':
    main()
