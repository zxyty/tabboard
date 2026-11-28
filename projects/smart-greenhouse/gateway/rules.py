"""Gateway node: the greenhouse's local brain, next to the Mosquitto broker on the same node.

- stores every reading in SQLite (/var/lib/greenhouse/readings.db)
- local rules, which keep working when the internet is down:
    air above FAN_ON_C -> fan on, below FAN_OFF_C -> fan off
    soil below DRY_PCT -> open the irrigation valve for WATER_S seconds
- forwards every reading to the cloud over HTTP
"""
import json
import sqlite3
import threading
import time
import urllib.request

import paho.mqtt.client as mqtt

CLOUD = 'http://10.9.0.100:8080/ingest'
FAN_ON_C, FAN_OFF_C = 28.0, 26.0
DRY_PCT, WATER_S = 30.0, 8

db = sqlite3.connect('/var/lib/greenhouse/readings.db', check_same_thread=False)
db.execute('CREATE TABLE IF NOT EXISTS readings (zone TEXT, seq INTEGER, ts REAL, body TEXT)')
state = {'fan': None, 'watering_until': 0}


def command(client, device, value):
    client.publish(f'greenhouse/actuator/{device}', value, qos=1, retain=True)
    print('command', device, value, flush=True)


def apply_rules(client, r):
    if r['temp_c'] > FAN_ON_C and state['fan'] != 'on':
        state['fan'] = 'on'; command(client, 'fan', 'on')
    elif r['temp_c'] < FAN_OFF_C and state['fan'] != 'off':
        state['fan'] = 'off'; command(client, 'fan', 'off')
    if r['soil_pct'] < DRY_PCT and time.time() > state['watering_until']:
        state['watering_until'] = time.time() + WATER_S
        command(client, 'valve', 'on')
        threading.Timer(WATER_S, command, (client, 'valve', 'off')).start()


def forward(body):
    req = urllib.request.Request(CLOUD, data=body.encode(), headers={'content-type': 'application/json'})
    try:
        urllib.request.urlopen(req, timeout=3).read()
    except OSError as e:
        print('cloud upload failed:', e, flush=True)


def on_message(client, userdata, msg):
    body = msg.payload.decode()
    r = json.loads(body)
    with db:
        db.execute('INSERT INTO readings VALUES (?, ?, ?, ?)', (r['zone'], r['seq'], r['ts'], body))
    apply_rules(client, r)
    forward(body)


def on_connect(client, userdata, flags, reason, properties):
    client.subscribe('greenhouse/+/telemetry', qos=1)
    print('connected to broker', reason, flush=True)


def main():
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id='gateway-rules')
    client.on_connect, client.on_message = on_connect, on_message
    client.connect_async('127.0.0.1', 1883, keepalive=30)
    client.loop_forever(retry_first_connection=True)


if __name__ == '__main__':
    main()
