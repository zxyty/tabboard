"""Gateway on a Raspberry Pi: reads the field probe (a Pico) on the serial port and runs frost protection.

The probe sends a line a second on /dev/ttyTB0 (on a real Pi: /dev/serial0, UART on GPIO14/15):
    $TLM,{"seq": 12, "air_c": 3.5, "soil_pct": 41, "pipe_c": 2.25}*5A
Every reading is appended to /var/lib/frost/readings.jsonl. When the irrigation pipe gets colder than
HEAT_ON_BELOW the gateway switches the pipe heater on, and off again above HEAT_OFF_ABOVE:
    $CMD,HEAT,1*0B
"""
import json
import os
import time

import serial

PORT = '/dev/ttyTB0'
LOG = '/var/lib/frost/readings.jsonl'
HEAT_ON_BELOW, HEAT_OFF_ABOVE = 3.0, 6.0


def checksum(text):
    x = 0
    for b in text.encode():
        x ^= b
    return '%02X' % x


def send(port, body):
    port.write(('$%s*%s\n' % (body, checksum(body))).encode())


def main():
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    port = serial.Serial(PORT, 115200, timeout=1)
    heat = None
    print('listening on', PORT, flush=True)
    with open(LOG, 'a') as log:
        while True:
            line = port.readline().decode().strip()
            if not line:
                continue
            body, cs = line[1:].split('*')
            kind, payload = body.split(',', 1)
            reading = json.loads(payload)
            log.write(json.dumps({'payload': payload, 'at': time.time()}) + '\n')
            log.flush()
            print('reading', reading, flush=True)
            pipe = reading['pipe_c']
            if pipe is not None and pipe < HEAT_ON_BELOW and heat != 1:
                send(port, 'CMD,HEAT,1')
                heat = 1
                print('pipe %.2f C: heater on' % pipe, flush=True)
            elif pipe is not None and pipe > HEAT_OFF_ABOVE and heat != 0:
                send(port, 'CMD,HEAT,0')
                heat = 0
                print('pipe %.2f C: heater off' % pipe, flush=True)


if __name__ == '__main__':
    main()
