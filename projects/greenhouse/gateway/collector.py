"""Gateway node: an MQTT broker that keeps every greenhouse reading it receives."""
import sys

sys.path.insert(0, '/opt/tabboard')
import mqttlite  # noqa: E402

mqttlite.serve(record_file='/var/lib/greenhouse/received.jsonl', topic='greenhouse/#')
