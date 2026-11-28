"""Gateway on a Raspberry Pi: reads the field probe (a Pico) on the serial port and runs frost protection.

Fixed version: a serial line can carry noise (EMI on a long cable, a probe rebooting mid-line), so every
line is checked (start marker, checksum, JSON) and bad ones are counted and skipped instead of killing the
gateway. A probe that reports a thermocouple fault gets the heater switched on: when the pipe temperature
is unknown in frost season, heating is the safe side.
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


def parse(raw):
    """A telemetry reading from one line, or None if the line is damaged."""
    try:
        line = raw.decode('ascii').strip()
    except UnicodeDecodeError:
        return None
    if not line.startswith('$') or '*' not in line:
        return None
    body, cs = line[1:].rsplit('*', 1)
    if checksum(body) != cs.upper():
        return None
    kind, _, payload = body.partition(',')
    if kind != 'TLM':
        return None
    try:
        reading = json.loads(payload)
    except ValueError:
        return None
    return (payload, reading) if isinstance(reading, dict) and 'seq' in reading else None


def main():
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    port = serial.Serial(PORT, 115200, timeout=1)
    heat, bad = None, 0
    print('listening on', PORT, flush=True)
    with open(LOG, 'a') as log:
        while True:
            raw = port.readline()
            if not raw.strip():
                continue
            parsed = parse(raw)
            if parsed is None:
                bad += 1
                print('skipped a damaged line (%d so far): %r' % (bad, raw[:60]), flush=True)
                continue
            payload, reading = parsed
            log.write(json.dumps({'payload': payload, 'at': time.time()}) + '\n')
            log.flush()
            print('reading', reading, flush=True)
            pipe = reading.get('pipe_c')
            want = heat
            if pipe is None:
                want = 1                      # thermocouple fault: fail safe
            elif pipe < HEAT_ON_BELOW:
                want = 1
            elif pipe > HEAT_OFF_ABOVE:
                want = 0
            if want != heat:
                send(port, 'CMD,HEAT,%d' % want)
                heat = want
                print('pipe %s C: heater %s' % (pipe, 'on' if want else 'off'), flush=True)


if __name__ == '__main__':
    main()
