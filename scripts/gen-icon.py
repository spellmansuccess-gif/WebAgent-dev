#!/usr/bin/env python3
"""
Generates the WebAgent app icon.
Design: dark zinc-950 background, bold cyan 'W' with glow + white accent dots.
Outputs icon-1024.png, then uses sips + iconutil to produce build/icon.icns.
"""
import os, subprocess, shutil
from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1024, 1024
BG      = (9, 9, 11, 255)        # zinc-950 #09090B
CYAN    = (6, 182, 212, 255)     # #06B6D4
WHITE   = (240, 252, 255, 255)   # near-white caps
GLOW    = (6, 182, 212, 55)      # translucent cyan for glow

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT       = os.path.dirname(SCRIPT_DIR)
PNG_OUT    = os.path.join(ROOT, "build", "icon-1024.png")
ICNS_OUT   = os.path.join(ROOT, "build", "icon.icns")
ICONSET    = os.path.join(ROOT, "build", "icon.iconset")

# ── Draw ──────────────────────────────────────────────────────────────────────

def draw_icon(size: int) -> Image.Image:
    img  = Image.new("RGBA", (size, size), BG)
    draw = ImageDraw.Draw(img)

    s = size / 1024  # scale factor

    # W shape anchor points (scaled)
    x1 = 155 * s;  x2 = 318 * s;  x3 = 512 * s
    x4 = 706 * s;  x5 = 869 * s
    yt = 226 * s   # top y
    yb = 838 * s   # bottom y
    ym = 562 * s   # mid-notch y

    segments = [
        (x1, yt, x2, yb),
        (x2, yb, x3, ym),
        (x3, ym, x4, yb),
        (x4, yb, x5, yt),
    ]

    lw = max(2, round(58 * s))    # stroke width
    cap = max(1, round(40 * s))   # cap dot radius

    # — Layer 1: soft glow (blur the W on a separate canvas) —
    glow_img  = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow_img)
    gw = lw + round(26 * s)
    for x1s, y1s, x2s, y2s in segments:
        glow_draw.line([(x1s, y1s), (x2s, y2s)],
                       fill=(CYAN[0], CYAN[1], CYAN[2], 160),
                       width=gw, joint="curve")
    glow_img = glow_img.filter(ImageFilter.GaussianBlur(radius=round(22 * s)))
    img = Image.alpha_composite(img, glow_img)
    draw = ImageDraw.Draw(img)

    # — Layer 2: main W strokes —
    for x1s, y1s, x2s, y2s in segments:
        draw.line([(x1s, y1s), (x2s, y2s)],
                  fill=CYAN, width=lw, joint="curve")

    # — Layer 3: rounded caps on stroke ends —
    for cx, cy in [(x1, yt), (x2, yb), (x3, ym), (x4, yb), (x5, yt)]:
        draw.ellipse(
            [cx - lw//2, cy - lw//2, cx + lw//2, cy + lw//2],
            fill=CYAN
        )

    # — Layer 4: white accent dots at top-left, center notch, top-right —
    for cx, cy in [(x1, yt), (x3, ym), (x5, yt)]:
        # Outer glow ring
        r2 = cap + round(8 * s)
        draw.ellipse([cx - r2, cy - r2, cx + r2, cy + r2],
                     fill=(255, 255, 255, 60))
        # Solid white dot
        draw.ellipse([cx - cap, cy - cap, cx + cap, cy + cap],
                     fill=WHITE)

    return img


# ── Save PNG ──────────────────────────────────────────────────────────────────

img1024 = draw_icon(1024)
img1024.save(PNG_OUT)
print(f"✓ Saved {PNG_OUT}")

# ── Build .iconset ────────────────────────────────────────────────────────────

os.makedirs(ICONSET, exist_ok=True)

sizes = [
    (16,   "icon_16x16.png"),
    (32,   "icon_16x16@2x.png"),
    (32,   "icon_32x32.png"),
    (64,   "icon_32x32@2x.png"),
    (128,  "icon_128x128.png"),
    (256,  "icon_128x128@2x.png"),
    (256,  "icon_256x256.png"),
    (512,  "icon_256x256@2x.png"),
    (512,  "icon_512x512.png"),
    (1024, "icon_512x512@2x.png"),
]

for px_size, filename in sizes:
    resized = draw_icon(px_size) if px_size < 1024 else img1024
    if px_size < 1024:
        resized = resized.resize((px_size, px_size), Image.LANCZOS)
    out = os.path.join(ICONSET, filename)
    resized.save(out)
    print(f"  {filename}")

# ── iconutil → .icns ─────────────────────────────────────────────────────────

result = subprocess.run(
    ["iconutil", "-c", "icns", ICONSET, "-o", ICNS_OUT],
    capture_output=True, text=True
)

if result.returncode != 0:
    print("iconutil error:", result.stderr)
    exit(1)

shutil.rmtree(ICONSET)
print(f"✓ Saved {ICNS_OUT}")
print("Done. Run `npm run dev` or rebuild the app to apply the new icon.")
