"""A tiny MQTT 3.1.1 broker and client for demos: QoS 0, exact topics or a trailing '#'.

Only the Python standard library, so a node needs nothing installed. Not a replacement for a real broker.
  python3 mqttlite.py broker
  python3 mqttlite.py sub HOST TOPIC COUNT
  python3 mqttlite.py pub HOST TOPIC COUNT      (publishes simulated temperature readings)
"""
import json
import socket
import socketserver
import struct
import sys
import threading
import time

PORT = 1883


def packet(kind, body):
    length, head = len(body), bytearray([kind])
    while True:
        length, digit = divmod(length, 128)
        head.append(digit | (128 if length else 0))
        if not length:
            return bytes(head) + body


def text(s):
    return struct.pack('>H', len(s.encode())) + s.encode()


def read_exact(sock, n):
    data = b''
    while len(data) < n:
        chunk = sock.recv(n - len(data))
        if not chunk:
            raise EOFError
        data += chunk
    return data


def read_packet(sock):
    first = read_exact(sock, 1)[0]
    length, shift = 0, 0
    while True:
        byte = read_exact(sock, 1)[0]
        length |= (byte & 127) << shift
        shift += 7
        if not byte & 128:
            return first, read_exact(sock, length)


def matches(pattern, topic):
    return pattern == topic or pattern == '#' or (pattern.endswith('/#') and topic.startswith(pattern[:-1]))


subscribers, lock = [], threading.Lock()


class Broker(socketserver.BaseRequestHandler):
    def handle(self):
        try:
            while True:
                first, body = read_packet(self.request)
                kind = first >> 4
                if kind == 1:        # CONNECT
                    self.request.sendall(packet(0x20, b'\x00\x00'))
                elif kind == 8:      # SUBSCRIBE
                    n = struct.unpack('>H', body[2:4])[0]
                    with lock:
                        subscribers.append((body[4:4 + n].decode(), self.request))
                    self.request.sendall(packet(0x90, body[:2] + b'\x00'))
                elif kind == 3:      # PUBLISH, QoS 0
                    n = struct.unpack('>H', body[:2])[0]
                    topic = body[2:2 + n].decode()
                    with lock:
                        for pattern, sock in subscribers:
                            if matches(pattern, topic):
                                sock.sendall(packet(0x30, body))
                elif kind == 12:     # PINGREQ
                    self.request.sendall(packet(0xD0, b''))
                elif kind == 14:     # DISCONNECT
                    return
        except (EOFError, OSError):
            pass
        finally:
            with lock:
                subscribers[:] = [s for s in subscribers if s[1] is not self.request]


def connect(host, client_id):
    sock = socket.create_connection((host, PORT), timeout=30)
    sock.sendall(packet(0x10, text('MQTT') + b'\x04\x02\x00\x3c' + text(client_id)))
    if read_packet(sock)[1] != b'\x00\x00':
        raise SystemExit('connection refused by broker')
    return sock


def main():
    role = sys.argv[1]
    if role == 'broker':
        socketserver.ThreadingTCPServer.allow_reuse_address = True
        socketserver.ThreadingTCPServer.daemon_threads = True
        with socketserver.ThreadingTCPServer(('0.0.0.0', PORT), Broker) as server:
            server.serve_forever()
    host, topic, count = sys.argv[2], sys.argv[3], int(sys.argv[4])
    sock = connect(host, f'{role}-{socket.gethostname()}')
    if role == 'sub':
        sock.sendall(packet(0x82, b'\x00\x01' + text(topic) + b'\x00'))
        read_packet(sock)
        print('subscribed', topic, flush=True)
        for _ in range(count):
            _, body = read_packet(sock)
            n = struct.unpack('>H', body[:2])[0]
            print(body[2:2 + n].decode(), body[2 + n:].decode(), flush=True)
    else:
        for i in range(1, count + 1):
            reading = {'node': socket.gethostname(), 'seq': i, 'temp_c': round(21.0 + i * 0.3, 1)}
            sock.sendall(packet(0x30, text(topic) + json.dumps(reading).encode()))
            print('published', i, flush=True)
            time.sleep(0.5)
    sock.sendall(packet(0xE0, b''))


if __name__ == '__main__':
    main()
