"""Sensor node: reads the temperature once a second and publishes it to the gateway over MQTT."""
import json
import sys
import time

sys.path.insert(0, '/opt/tabboard')
import mqttlite  # noqa: E402

GATEWAY = '10.9.0.1'
TOPIC = 'greenhouse/temp'
COUNT = 12


def read_temperature(seq):
    # simulated probe; on hardware this would read the sensor over I2C or 1-Wire
    return round(21.0 + seq * 0.2, 1)


def main():
    sock = mqttlite.connect(GATEWAY, 'sensor')
    print('connected to', GATEWAY, flush=True)
    for seq in range(1, COUNT + 1):
        reading = {'seq': seq, 'temp_c': read_temperature(seq)}
        mqttlite.publish(sock, TOPIC, json.dumps(reading))
        print('sent', seq, flush=True)
        time.sleep(1)


if __name__ == '__main__':
    main()
