#!/usr/bin/env python
"""Draw packaging/musheefact.ico: a staff with an eighth note, in the app's maroon (#8a2a1a) on cream.

    python packaging/make_icon.py [OUT.ico]

Needs Pillow (in requirements.txt). The .ico is committed; run this again only to change the design.
Each size is drawn at 4x and scaled down, so the small sizes stay crisp.
"""
from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageDraw

MAROON = (138, 42, 26, 255)
CREAM = (251, 246, 236, 255)
SIZES = [16, 24, 32, 48, 64, 128, 256]


def draw(size: int) -> Image.Image:
    s = size * 4
    im = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    r = s * 0.18
    d.rounded_rectangle([s * 0.02, s * 0.02, s * 0.98, s * 0.98], radius=r, fill=CREAM, outline=MAROON,
                        width=max(4, int(s * 0.045)))
    # five staff lines (fewer, thicker lines at tiny sizes)
    lines = 5 if size >= 32 else 3
    top, bottom = s * 0.30, s * 0.70
    gap = (bottom - top) / (lines - 1)
    lw = max(4, int(s * (0.022 if size >= 32 else 0.04)))
    for i in range(lines):
        y = top + i * gap
        d.line([s * 0.14, y, s * 0.86, y], fill=MAROON, width=lw)
    # an eighth note: head on the lower lines, stem up, flag
    hx, hy = s * 0.46, top + gap * (lines - 1) * 0.78
    hw, hh = s * 0.17, s * 0.125
    head = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(head).ellipse([hx - hw, hy - hh, hx + hw, hy + hh], fill=MAROON)
    head = head.rotate(20, center=(hx, hy), resample=Image.BICUBIC)
    im.alpha_composite(head)
    sw = max(4, int(s * 0.045))
    sx = hx + hw * 0.88
    stem_top = s * 0.14
    d.line([sx, hy - hh * 0.3, sx, stem_top], fill=MAROON, width=sw)
    d.polygon([(sx - sw / 2, stem_top), (sx + s * 0.20, stem_top + s * 0.17), (sx + s * 0.13, stem_top + s * 0.30),
               (sx + s * 0.11, stem_top + s * 0.21), (sx - sw / 2, stem_top + s * 0.12)], fill=MAROON)
    return im.resize((size, size), Image.LANCZOS)


def main(argv: list[str]) -> int:
    out = Path(argv[0]) if argv else Path(__file__).with_name("musheefact.ico")
    images = [draw(n) for n in SIZES]
    images[-1].save(out, format="ICO", sizes=[(n, n) for n in SIZES], append_images=images[:-1])
    print(f"{out}: {out.stat().st_size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
