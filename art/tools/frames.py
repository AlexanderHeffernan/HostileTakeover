"""Make simple animation frames for a silhouette dweller from its single standing sprite.

Usage:
  python -I frames.py <in.png> <out_strip.png>

The strip holds three frames of the same size, bottom-aligned:
  0 stand   the original sprite
  1 stride  legs spread from the hip down (alternate with stand to walk)
  2 work    knees bent and leaning forward (alternate with stand to dig, tend, hammer)

Silhouettes have no faces or limbs to animate, so moving the legs and posture is enough to read
as life at 56 px. Every pixel is moved whole; no new colours are made.
"""
import sys

import numpy as np
from PIL import Image

src, dst = sys.argv[1:]
a = np.array(Image.open(src).convert("RGBA"))
h, w = a.shape[:2]
PAD = 3
canvas = lambda: np.zeros((h, w + 2 * PAD, 4), np.uint8)

stand = canvas()
stand[:, PAD:PAD + w] = a

# Legs are the bottom ~30%. Split them at the middle of the opaque pixels there.
hip = int(h * 0.68)
legs = a[hip:, :, 3] > 0
mid = int(round(np.nonzero(legs)[1].mean())) if legs.any() else w // 2

stride = canvas()
stride[:hip, PAD:PAD + w] = a[:hip]
for y in range(hip, h):
    k = round(2.4 * (y - hip) / (h - 1 - hip))  # 0 at the hip, 2 at the feet
    row = a[y]
    left, right = row.copy(), row.copy()
    left[mid:] = 0
    right[:mid] = 0
    for part, dx in ((left, -k), (right, k)):
        xs = np.nonzero(part[:, 3])[0]
        stride[y, PAD + xs + dx] = part[xs]
# A spread stance sits a pixel lower.
stride = np.roll(stride, 1, axis=0)
stride[0] = 0

# Work: drop three rows at the knees, then lean the upper body forward a pixel or two.
work = canvas()
knee = int(h * 0.82)
bent = np.concatenate([a[:knee - 3], a[knee:]])
off = h - bent.shape[0]
for y in range(bent.shape[0]):
    lean = 2 if y < h * 0.35 else 1 if y < h * 0.6 else 0
    work[off + y, PAD + lean:PAD + lean + w] = bent[y]

Image.fromarray(np.concatenate([stand, stride, work], axis=1)).save(dst)
print(dst, (w + 2 * PAD) * 3, h)
