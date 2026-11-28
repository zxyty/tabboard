"""Field probe on a Raspberry Pi Pico, MicroPython.

Reads air temperature (TMP102 on I2C0), soil moisture (capacitive probe on ADC0 / GP26) and the temperature of
the irrigation pipe (K-type thermocouple on a MAX31855, SPI0). Once a second it sends a telemetry line over
UART0 to the gateway, NMEA style with an XOR checksum:

    $TLM,{"seq": 12, "air_c": 3.5, "soil_pct": 41, "pipe_c": 2.25}*5A

and it obeys the gateway's commands for the pipe heater relay on GP15:

    $CMD,HEAT,1*0B
"""
import json
import time

from machine import ADC, I2C, SPI, UART, Pin

uart = UART(0, 115200, tx=Pin(0), rx=Pin(1))
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=100_000)
spi = SPI(0, baudrate=1_000_000, sck=Pin(18), mosi=Pin(19), miso=Pin(16))
tc_cs = Pin(17, Pin.OUT, value=1)
soil_adc = ADC(26)
heater = Pin(15, Pin.OUT, value=0)

TMP102 = 0x48
DRY_V, WET_V = 2.8, 1.2          # probe output in dry air and in water


def checksum(text):
    x = 0
    for b in text.encode():
        x ^= b
    return '%02X' % x


def air_c():
    b = i2c.readfrom_mem(TMP102, 0x00, 2)
    raw = (b[0] << 4) | (b[1] >> 4)
    if raw & 0x800:
        raw -= 1 << 12
    return raw * 0.0625


def pipe_c():
    """Thermocouple temperature, or None when the MAX31855 reports a fault (open or shorted probe)."""
    tc_cs(0)
    frame = int.from_bytes(spi.read(4), 'big')
    tc_cs(1)
    if frame & 0x10000:
        return None
    t = (frame >> 18) & 0x3FFF
    if t & 0x2000:
        t -= 0x4000
    return t * 0.25


def soil_pct():
    volts = soil_adc.read_u16() * 3.3 / 65535
    return round(max(0, min(100, (DRY_V - volts) / (DRY_V - WET_V) * 100)))


def send(body):
    uart.write('$%s*%s\n' % (body, checksum(body)))


def handle(line):
    try:
        text = line.decode().strip()
    except UnicodeError:
        return
    if not text.startswith('$') or '*' not in text:
        return
    body, cs = text[1:].rsplit('*', 1)
    if checksum(body) != cs:
        print('bad checksum', text)
        return
    parts = body.split(',')
    if parts[:2] == ['CMD', 'HEAT'] and len(parts) == 3:
        heater.value(parts[2] == '1')
        print('heater', 'on' if heater.value() else 'off')


def main():
    seq = 0
    buf = b''
    last = time.ticks_add(time.ticks_ms(), -1000)
    print('probe up')
    while True:
        data = uart.read()
        if data:
            buf += data
            while b'\n' in buf:
                line, buf = buf.split(b'\n', 1)
                handle(line)
            buf = buf[-200:]
        if time.ticks_diff(time.ticks_ms(), last) >= 1000:
            last = time.ticks_ms()
            seq += 1
            reading = {'seq': seq, 'air_c': air_c(), 'soil_pct': soil_pct(), 'pipe_c': pipe_c()}
            send('TLM,' + json.dumps(reading))
            print('sent', reading)
        time.sleep_ms(20)


main()
