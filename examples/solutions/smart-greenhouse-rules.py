"""Reference fix for projects/smart-greenhouse/gateway/rules.py, used by the self-test (lab/cli.mjs --use).

Store and forward: every reading goes into an SQLite outbox in the same transaction that stores it, and a
separate thread sends the outbox to the cloud in order, deleting a row only after the cloud accepted it.
While the uplink is down, readings wait (on disk, so a gateway restart keeps them) and the local rules go on.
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
DB = '/var/lib/greenhouse/readings.db'

db = sqlite3.connect(DB, check_same_thread=False)
lock = threading.Lock()
with lock, db:
    db.execute('CREATE TABLE IF NOT EXISTS readings (zone TEXT, seq INTEGER, ts REAL, body TEXT)')
    db.execute('CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT)')
state = {'fan': None, 'watering_until': 0}
wake = threading.Event()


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


def uplink():
    while True:
        with lock:
            row = db.execute('SELECT id, body FROM outbox ORDER BY id LIMIT 1').fetchone()
        if row is None:
            wake.wait(5); wake.clear(); continue
        req = urllib.request.Request(CLOUD, data=row[1].encode(), headers={'content-type': 'application/json'})
        try:
            urllib.request.urlopen(req, timeout=3).read()
        except OSError as e:
            print('cloud unreachable, will retry:', e, flush=True)
            time.sleep(2)
            continue
        with lock, db:
            db.execute('DELETE FROM outbox WHERE id = ?', (row[0],))


def on_message(client, userdata, msg):
    body = msg.payload.decode()
    r = json.loads(body)
    with lock, db:
        db.execute('INSERT INTO readings VALUES (?, ?, ?, ?)', (r['zone'], r['seq'], r['ts'], body))
        db.execute('INSERT INTO outbox (body) VALUES (?)', (body,))
    wake.set()
    apply_rules(client, r)


def on_connect(client, userdata, flags, reason, properties):
    client.subscribe('greenhouse/+/telemetry', qos=1)
    print('connected to broker', reason, flush=True)


def main():
    threading.Thread(target=uplink, daemon=True).start()
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id='gateway-rules')
    client.on_connect, client.on_message = on_connect, on_message
    client.connect_async('127.0.0.1', 1883, keepalive=30)
    client.loop_forever(retry_first_connection=True)


if __name__ == '__main__':
    main()
