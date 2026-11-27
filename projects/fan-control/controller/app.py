"""Controller node: reads a TMP102 temperature sensor over I2C and switches a fan relay on GPIO17.

On above ON_C, off below OFF_C (the gap keeps the relay from chattering around one threshold).
The same code runs on a Raspberry Pi with a TMP102 on I2C bus 1 (set BUS = 1) and a relay on GPIO17.
"""
import time

from gpiozero import OutputDevice
from smbus2 import SMBus

BUS, ADDR = 0, 0x48
ON_C, OFF_C = 28.0, 26.0


def read_celsius(bus):
    word = bus.read_word_data(ADDR, 0x00)
    raw = ((word & 0xFF) << 8 | word >> 8) >> 4     # the chip sends the high byte first
    if raw & 0x800:                                  # 12-bit two's complement
        raw -= 1 << 12
    return raw * 0.0625


def main():
    fan = OutputDevice(17)
    with SMBus(BUS) as bus:
        while True:
            t = read_celsius(bus)
            if t > ON_C and not fan.value:
                fan.on()
                print(f'{t:.2f} C: fan on', flush=True)
            elif t < OFF_C and fan.value:
                fan.off()
                print(f'{t:.2f} C: fan off', flush=True)
            time.sleep(1)


if __name__ == '__main__':
    main()
