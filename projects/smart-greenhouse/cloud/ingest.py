"""Cloud node: a small HTTP ingest service, standing in for the greenhouse's cloud backend.

POST /ingest with a JSON reading appends it to /var/lib/cloud/readings.jsonl; GET /readings returns them.
"""
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

STORE = '/var/lib/cloud/readings.jsonl'
os.makedirs(os.path.dirname(STORE), exist_ok=True)


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != '/ingest':
            return self.send_error(404)
        body = self.rfile.read(int(self.headers.get('content-length', 0)))
        reading = json.loads(body)
        with open(STORE, 'a') as f:
            f.write(json.dumps({'payload': json.dumps(reading)}) + '\n')
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        if self.path != '/readings':
            return self.send_error(404)
        data = open(STORE, 'rb').read() if os.path.exists(STORE) else b''
        self.send_response(200)
        self.send_header('content-type', 'application/x-ndjson')
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


ThreadingHTTPServer(('0.0.0.0', 8080), Handler).serve_forever()
