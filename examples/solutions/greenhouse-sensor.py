"""Reference fix for projects/greenhouse/sensor/app.py, used by the self-test (lab/cli.mjs --use).

QoS 1 so the broker confirms every reading, and reconnect-and-resend until it does.
The gateway may then see a reading twice; the test counts distinct sequence numbers.
"""
import json
import sys
import time

sys.path.insert(0, '/opt/tabboard')
import mqttlite  # noqa: E402

GATEWAY = '10.9.0.1'
TOPIC = 'greenhouse/temp'
COUNT = 12


def read_temperature(seq):
    return round(21.0 + seq * 0.2, 1)


def main():
    sock = None
    for seq in range(1, COUNT + 1):
        reading = json.dumps({'seq': seq, 'temp_c': read_temperature(seq)})
        while True:
            try:
                if sock is None:
                    sock = mqttlite.connect(GATEWAY, 'sensor')
                    print('connected to', GATEWAY, flush=True)
                mqttlite.publish(sock, TOPIC, reading, qos=1, pid=seq, timeout=2)
                break
            except OSError as e:
                print('retry', seq, type(e).__name__, flush=True)
                if sock:
                    sock.close()
                sock = None
                time.sleep(1)
        print('sent', seq, flush=True)
        time.sleep(1)


if __name__ == '__main__':
    main()
