"""Pure-Python 16-bit pixel-art PNG generator for EKOL PWA icons."""

from __future__ import annotations

import struct
import zlib
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
ICONS_DIR = BASE_DIR / "static" / "icons"

# 24x24 pixel-art steaming coffee cup on warm EKOL orange rounded tile
PALETTE: dict[str, tuple[int, int, int, int]] = {
    ".": (0, 0, 0, 0),
    "B": (146, 58, 22, 255),   # deep orange border
    "O": (232, 119, 53, 255),  # signature EKOL pillar orange
    "L": (246, 152, 86, 255),  # warm orange highlight
    "D": (196, 86, 36, 255),   # warm orange shadow
    "K": (43, 30, 28, 255),    # pixel outline
    "W": (250, 244, 232, 255), # cream cup highlight
    "C": (229, 214, 192, 255), # cream cup midtone
    "S": (184, 162, 138, 255), # cup shadow & saucer shade
    "E": (74, 42, 27, 255),    # dark espresso
    "F": (132, 82, 52, 255),   # coffee crema highlight
    "M": (255, 250, 240, 220), # steam puff bright
    "N": (255, 244, 228, 150), # steam puff soft
}

GRID = [
    "....BBBBBBBBBBBBBBBB....",
    "..BBLLLLLLLLLLLLLLLLBB..",
    ".BLLOOOOOOOOOOOOOOOOOOB.",
    ".BLO......N....N.....OB.",
    "BLOO.....M....M......OOB",
    "BLOO......M....M.....OOB",
    "BOOO.....N....N......OOB",
    "BOOO.................OOB",
    "BOOO...KKKKKKKKKK....OOB",
    "BOOO..KWWWWWWWWWWK...OOB",
    "BOOO..KWEFFEEFFEEWK..OOB",
    "BOOO..KWWWWWWWWWWKKK.OOB",
    "BOOO..KWWWWCCCCCCKWK.OOB",
    "BOOO..KWWWWCCCCCCKWK.OOB",
    "BOOO..KWWWWCCCCCCKK..OOB",
    "BOOO..KWWWWCCCCCCK...OOB",
    "BOOO...KWWCCCCCCK....OOB",
    "BOOO..KKSCCCCCCCSKK..OOB",
    "BOOO.KWWWWSSSSSSSSWK.OOB",
    "BOOO..KKKKKKKKKKKKK..OOB",
    "BDOO.................DDB",
    ".BDOOOOOOOOOOOOOOOOOODB.",
    "..BBDDDDDDDDDDDDDDDDBB..",
    "....BBBBBBBBBBBBBBBB....",
]


def _encode_png(width: int, height: int, rgba_rows: list[bytes]) -> bytes:
    """Encode raw RGBA scanlines into a valid PNG binary."""
    raw = b"".join(b"\x00" + row for row in rgba_rows)
    compressed = zlib.compress(raw, level=9)

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", compressed)
        + chunk(b"IEND", b"")
    )


def render_icon(size: int, opaque_bg: bool = False) -> bytes:
    """Nearest-neighbor upscale the 24x24 pixel grid to `size x size`."""
    grid_h = len(GRID)
    grid_w = len(GRID[0])
    bg_rgba = (34, 26, 23, 255) if opaque_bg else (0, 0, 0, 0)

    rows: list[bytes] = []
    for y in range(size):
        gy = (y * grid_h) // size
        row_chars = GRID[gy]
        row_buf = bytearray()
        for x in range(size):
            gx = (x * grid_w) // size
            ch = row_chars[gx]
            rgba = bg_rgba if ch == "." else PALETTE[ch]
            row_buf.extend(rgba)
        rows.append(bytes(row_buf))
    return _encode_png(size, size, rows)


def main() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    (ICONS_DIR / "icon-192.png").write_bytes(render_icon(192, opaque_bg=False))
    (ICONS_DIR / "icon-512.png").write_bytes(render_icon(512, opaque_bg=False))
    (ICONS_DIR / "apple-touch-icon.png").write_bytes(render_icon(180, opaque_bg=True))
    print("Generated EKOL pixel-art PNG icons in", ICONS_DIR)


if __name__ == "__main__":
    main()
