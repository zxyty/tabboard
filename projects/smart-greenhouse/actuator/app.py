"""Actuator node: a fan relay on GPIO17 and an irrigation valve relay on GPIO27, driven by MQTT commands.

Commands are retained on the broker, so after a restart the node picks up the last one.
"""
import paho.mqtt.client as mqtt
from gpiozero import OutputDevice

RELAYS = {'fan': OutputDevice(17), 'valve': OutputDevice(27)}


def on_connect(client, userdata, flags, reason, properties):
    client.subscribe('greenhouse/actuator/+', qos=1)
    print('connected to broker', reason, flush=True)


def on_message(client, userdata, msg):
    device, value = msg.topic.rsplit('/', 1)[1], msg.payload.decode()
    relay = RELAYS.get(device)
    if relay is None:
        return
    relay.on() if value == 'on' else relay.off()
    print(device, value, flush=True)


def main():
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id='actuator')
    client.on_connect, client.on_message = on_connect, on_message
    client.connect_async('10.9.0.1', 1883, keepalive=30)
    client.loop_forever(retry_first_connection=True)


if __name__ == '__main__':
    main()
