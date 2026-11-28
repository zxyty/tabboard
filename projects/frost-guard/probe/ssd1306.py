"""Minimal SSD1306 OLED driver (128x64, I2C) on top of MicroPython's framebuf.

Same usage as the common ssd1306 module: draw with the FrameBuffer methods (text, fill_rect, hline...), then
show() sends the whole picture. Written for this project; works on a real SSD1306 module as well.
"""
import framebuf

_INIT = (
    0xAE,              # display off
    0x20, 0x00,        # horizontal addressing
    0x40,              # start line 0
    0xA1,              # segment remap: column 127 is SEG0 (the usual module orientation)
    0xA8, 63,          # multiplex ratio: 64 rows
    0xC8,              # COM scan direction: remapped
    0xD3, 0x00,        # display offset 0
    0xDA, 0x12,        # COM pins: alternative, no remap
    0xD5, 0x80,        # clock divide / oscillator
    0xD9, 0xF1,        # pre-charge
    0xDB, 0x30,        # VCOMH deselect level
    0x81, 0xCF,        # contrast
    0xA4,              # follow RAM content
    0xA6,              # not inverted
    0x8D, 0x14,        # charge pump on
    0xAF,              # display on
)


class SSD1306(framebuf.FrameBuffer):
    def __init__(self, i2c, addr=0x3C, width=128, height=64):
        self.i2c, self.addr, self.width, self.height = i2c, addr, width, height
        self.pages = height // 8
        self.buffer = bytearray(self.pages * width)
        super().__init__(self.buffer, width, height, framebuf.MONO_VLSB)
        for c in _INIT:
            self._cmd(c)
        self.fill(0)
        self.show()

    def _cmd(self, c):
        self.i2c.writeto(self.addr, bytes((0x80, c)))

    def poweroff(self):
        self._cmd(0xAE)

    def poweron(self):
        self._cmd(0xAF)

    def invert(self, on):
        self._cmd(0xA7 if on else 0xA6)

    def show(self):
        for c in (0x21, 0, self.width - 1, 0x22, 0, self.pages - 1):
            self._cmd(c)
        self.i2c.writevto(self.addr, (b'\x40', self.buffer))
