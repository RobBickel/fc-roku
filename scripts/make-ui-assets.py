#!/usr/bin/env python3
"""Draws the app's UI images into src/images (committed). Needs Pillow; fonts are macOS Helvetica Neue.

Splash and channel icons: flame + wordmark, centred as a group (checked by measuring drawn pixels, not by layout maths).
Hero scrims, tile shade and the 9-patch focus ring are what make text readable over any artwork.
"""
import os
from PIL import Image, ImageDraw, ImageFont

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "images")
FONT = "/System/Library/Fonts/HelveticaNeue.ttc"
BG, FLAME, INK = (11, 11, 15), (255, 106, 43), (255, 255, 255)

# Flame outline (cubic Béziers) in a 140 x 230 box.
FLAME_PATH = [((70, 0), (120, 70), (150, 100), (130, 170)), ((130, 170), (120, 210), (90, 230), (70, 230)),
              ((70, 230), (40, 230), (5, 210), (0, 170)), ((0, 170), (-5, 130), (25, 105), (35, 70)),
              ((35, 70), (50, 105), (62, 115), (70, 120)), ((70, 120), (75, 80), (70, 40), (70, 0))]


def bezier(p0, p1, p2, p3, n=40):
    return [tuple((1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d
                  for a, b, c, d in zip(p0, p1, p2, p3)) for t in (i / n for i in range(n + 1))]


def flame_points(scale, ox, oy):
    pts = []
    for seg in FLAME_PATH:
        pts += [(ox + x * scale, oy + y * scale) for x, y in bezier(*seg)]
    return pts


def logo(w, h, flame_h, text_px, gap, ss=4):
    """Flame above the wordmark, the group centred on the canvas. Drawn at ss x and downsampled (anti-aliasing)."""
    W, H = w * ss, h * ss
    im = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(im)
    font = ImageFont.truetype(FONT, text_px * ss, index=1)
    word = "fire_channel"
    tb = d.textbbox((0, 0), word, font=font)
    tw, th = tb[2] - tb[0], tb[3] - tb[1]
    scale = flame_h * ss / 230
    fw = 150 * scale  # path spans x -5..150 at most; measured below
    group_h = flame_h * ss + gap * ss + th
    top = (H - group_h) / 2
    pts = flame_points(scale, 0, top)
    xs = [p[0] for p in pts]
    dx = W / 2 - (min(xs) + max(xs)) / 2
    d.polygon([(x + dx, y) for x, y in pts], fill=FLAME)
    d.text(((W - tw) / 2 - tb[0], top + flame_h * ss + gap * ss - tb[1]), word, font=font, fill=INK)
    return im.resize((w, h), Image.LANCZOS)


def content_center(im):
    px = im.load(); w, h = im.size
    xs, ys = [], []
    for y in range(0, h, 2):
        for x in range(0, w, 2):
            if sum(abs(a - b) for a, b in zip(px[x, y], BG)) > 60:
                xs.append(x); ys.append(y)
    return (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2


def check_centered(im, name, tol=3):
    cx, cy = content_center(im)
    w, h = im.size
    assert abs(cx - w / 2) <= tol and abs(cy - h / 2) <= tol, f"{name} off centre: content at {cx:.0f},{cy:.0f} vs {w/2},{h/2}"
    print(f"{name}: centred (content {cx:.0f},{cy:.0f}, canvas {w/2:.0f},{h/2:.0f})")


def gradient_alpha(size, stops, horizontal):
    """RGBA black with alpha interpolated through (position 0..1, alpha 0..255) stops."""
    w, h = size
    n = w if horizontal else h
    line = []
    for i in range(n):
        t = i / (n - 1)
        for (t0, a0), (t1, a1) in zip(stops, stops[1:]):
            if t0 <= t <= t1:
                line.append(int(a0 + (a1 - a0) * (t - t0) / (t1 - t0) if t1 > t0 else a1)); break
    strip = Image.new("L", (n, 1)); strip.putdata(line)
    alpha = strip.resize((w, h)) if horizontal else strip.rotate(-90, expand=True).resize((w, h))
    im = Image.new("RGBA", size, BG + (0,)); im.putalpha(alpha)
    return im


def focus_ring(size=48, radius=8, stroke=5):
    """Roku 9-patch: a 1 px frame whose black pixels on the top/left edges mark the stretchable middle."""
    ss = 4
    ring = Image.new("RGBA", (size * ss, size * ss), (0, 0, 0, 0))
    ImageDraw.Draw(ring).rounded_rectangle((0, 0, size * ss - 1, size * ss - 1), radius * ss, outline=INK + (255,), width=stroke * ss)
    ring = ring.resize((size, size), Image.LANCZOS)
    im = Image.new("RGBA", (size + 2, size + 2), (0, 0, 0, 0))
    im.paste(ring, (1, 1))
    px = im.load()
    for i in range(radius + 1, size - radius + 1):
        px[i, 0] = (0, 0, 0, 255); px[0, i] = (0, 0, 0, 255)
    return im


def main():
    splash = logo(1920, 1080, 300, 72, 56)
    check_centered(splash, "splash_fhd.png"); splash.save(os.path.join(OUT, "splash_fhd.png"))
    for name, (w, h), fh, tp, gap in [("icon_fhd.png", (540, 405), 190, 46, 26), ("icon_hd.png", (290, 218), 100, 25, 14)]:
        im = logo(w, h, fh, tp, gap)
        check_centered(im, name); im.save(os.path.join(OUT, name))
    # Hero: darken the left for the title block, and the bottom where the rails sit.
    gradient_alpha((1920, 1080), [(0, 235), (0.35, 200), (0.62, 40), (1, 0)], True).save(os.path.join(OUT, "scrim_left.png"))
    gradient_alpha((1920, 1080), [(0, 0), (0.42, 0), (0.62, 215), (0.72, 255), (1, 255)], False).save(os.path.join(OUT, "scrim_bottom.png"))
    gradient_alpha((384, 216), [(0, 0), (0.45, 0), (1, 230)], False).save(os.path.join(OUT, "tile_shade.png"))
    focus_ring().save(os.path.join(OUT, "focus_ring.9.png"))
    print("ui assets written to", os.path.normpath(OUT))


if __name__ == "__main__":
    main()
