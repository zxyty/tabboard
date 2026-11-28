#!/usr/bin/env python3
"""Tabboard peripheral daemon: the bench's side door into the virtual board, over vsock (host CID 2, port 5600).

Reports every change on the simulated GPIO lines, and takes what the outside world does to the board:
pulling an input up or down, and writing a register of a simulated I2C device. It also provides a serial
port, /dev/ttyTB0 (a pseudo-terminal), whose other end the bench wires to another device such as a Pico's UART.
Newline-delimited JSON:
  node -> bench   {"t": "hello", "lines": 28, "gpio": [0, 1, ...]}   {"t": "gpio", "line": 17, "value": 1}
                  {"t": "uart", "data": "<base64>"}
  bench -> node   {"t": "pull", "line": 27, "value": 1}   {"t": "i2c_word", "bus": 0, "addr": 72, "reg": 0, "value": 6688}
                  {"t": "uart", "data": "<base64>"}
Only the Python standard library; started at boot by tabboard-periphd.service.
"""
import base64
import ctypes
import fcntl
import json
import os
import select
import socket
import time
import tty

PORT = 5600
INFO = '/run/tabboard/gpio'
TTY = '/dev/ttyTB0'


class SmbusData(ctypes.Union):
    _fields_ = [('byte', ctypes.c_uint8), ('word', ctypes.c_uint16), ('block', ctypes.c_uint8 * 34)]


class SmbusIoctl(ctypes.Structure):
    _fields_ = [('read_write', ctypes.c_uint8), ('command', ctypes.c_uint8), ('size', ctypes.c_uint32), ('data', ctypes.POINTER(SmbusData))]


I2C_SLAVE_FORCE, I2C_SMBUS, SMBUS_WRITE, SMBUS_WORD_DATA, SMBUS_BYTE_DATA = 0x0706, 0x0720, 0, 3, 2


def i2c_write(bus, addr, reg, value, size):
    fd = os.open(f'/dev/i2c-{bus}', os.O_RDWR)
    try:
        fcntl.ioctl(fd, I2C_SLAVE_FORCE, addr)
        data = SmbusData()
        if size == SMBUS_WORD_DATA:
            data.word = value & 0xFFFF
        else:
            data.byte = value & 0xFF
        fcntl.ioctl(fd, I2C_SMBUS, SmbusIoctl(SMBUS_WRITE, reg, size, ctypes.pointer(data)))
    finally:
        os.close(fd)


def lines():
    dev, chip = open(INFO).read().split()
    base = f'/sys/devices/platform/{dev}/{chip}'
    n = sum(1 for d in os.listdir(base) if d.startswith('sim_gpio'))
    return base, n


def read_all(base, n):
    out = []
    for i in range(n):
        try:
            out.append(int(open(f'{base}/sim_gpio{i}/value').read().strip()))
        except (OSError, ValueError):
            out.append(-1)
    return out


def open_tty():
    """A raw pseudo-terminal at /dev/ttyTB0; we keep its far end open so it survives programs closing it."""
    master, slave = os.openpty()
    tty.setraw(slave)
    try:
        os.unlink(TTY)
    except FileNotFoundError:
        pass
    os.symlink(os.ttyname(slave), TTY)
    os.chmod(os.ttyname(slave), 0o666)
    os.set_blocking(master, False)
    return master, slave


def serve(sock, base, n, master):
    last = read_all(base, n)
    sock.sendall((json.dumps({'t': 'hello', 'lines': n, 'gpio': last, 'tty': TTY}) + '\n').encode())
    buf = b''
    while True:
        ready, _, _ = select.select([sock, master], [], [], 0.05)
        if master in ready:
            try:
                data = os.read(master, 4096)
            except OSError:
                data = b''
            if data:
                sock.sendall((json.dumps({'t': 'uart', 'data': base64.b64encode(data).decode()}) + '\n').encode())
        if sock in ready:
            chunk = sock.recv(4096)
            if not chunk:
                return
            buf += chunk
            while b'\n' in buf:
                line, buf = buf.split(b'\n', 1)
                try:
                    m = json.loads(line)
                    if m['t'] == 'pull':
                        open(f'{base}/sim_gpio{int(m["line"])}/pull', 'w').write('pull-up' if m['value'] else 'pull-down')
                    elif m['t'] == 'uart':
                        os.write(master, base64.b64decode(m['data']))
                    elif m['t'] in ('i2c_word', 'i2c_byte'):
                        i2c_write(int(m.get('bus', 0)), int(m['addr']), int(m['reg']), int(m['value']),
                                  SMBUS_WORD_DATA if m['t'] == 'i2c_word' else SMBUS_BYTE_DATA)
                except Exception as e:  # report and keep serving
                    sock.sendall((json.dumps({'t': 'error', 'error': str(e)[:200]}) + '\n').encode())
        now = read_all(base, n)
        for i, (a, b) in enumerate(zip(last, now)):
            if a != b:
                sock.sendall((json.dumps({'t': 'gpio', 'line': i, 'value': b}) + '\n').encode())
        last = now


def main():
    while not os.path.exists(INFO):
        time.sleep(1)
    base, n = lines()
    master, _slave = open_tty()
    while True:
        try:
            with socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM) as s:
                s.connect((socket.VMADDR_CID_HOST, PORT))
                serve(s, base, n, master)
        except OSError:
            pass
        time.sleep(2)


if __name__ == '__main__':
    main()
