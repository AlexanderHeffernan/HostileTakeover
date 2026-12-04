"""Turn an image-model PNG drawn on flat magenta into a real pixel-art asset.

Usage:
  python -I pipeline.py <pixelfixer/python dir> <in.png> <out.png> [--size WxH]

Steps:
  1. Crop to the subject (everything that isn't magenta), with a small margin.
  2. Find the implied pixel grid with Pixel Art Fixer, or, with --size, force the
     grid so the subject becomes exactly W x H true pixels (used for room modules,
     which must all be 344x114).
  3. Rebuild one colour per cell, key out magenta, make alpha binary, recolour
     outline pixels that blended with the magenta, and trim.
"""
import json
import sys

import numpy as np
from PIL import Image

args = sys.argv[1:]
size = None
height = None
if "--size" in args:
    i = args.index("--size")
    size = tuple(int(v) for v in args[i + 1].split("x"))
    del args[i:i + 2]
if "--height" in args:  # sprites: force the subject to exactly this many pixels tall
    i = args.index("--height")
    height = int(args[i + 1])
    del args[i:i + 2]
fixer_dir, src, dst = args
sys.path.insert(0, fixer_dir)
from pixelfixer import detect  # noqa: E402
from pixelfixer.reconstruct import reconstruct  # noqa: E402


def is_magenta(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    return (r - g > 50) & (b - g > 50)


rgba = np.array(Image.open(src).convert("RGBA"))
ys, xs = np.where(~is_magenta(rgba[:, :, :3].astype(int)))
if size:
    # Rooms: crop exactly to the frame so the forced grid lines up with its edges.
    rgba = rgba[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    h, w = rgba.shape[:2]
    cols, rows = size
    step_x, step_y, how = w / cols, h / rows, "forced"
elif height:
    rgba = rgba[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    h, w = rgba.shape[:2]
    rows = height
    step_y = step_x = h / rows
    cols = max(1, round(w / step_x))
    step_x = w / cols
    how = "forced-height"
else:
    pad = 24
    rgba = rgba[max(ys.min() - pad, 0):ys.max() + pad, max(xs.min() - pad, 0):xs.max() + pad]
    r = detect(rgba)
    step_x, step_y, cols, rows, how = r["step_x"], r["step_y"], r["cols"], r["rows"], r["consensus"]

a = np.array(Image.fromarray(reconstruct(rgba, step_x, step_y, cols, rows)).convert("RGBA"))
rgb = a[:, :, :3].astype(int)
if size:
    # Edge cells that straddle the frame border pick up magenta; give them the nearest frame colour.
    from scipy.ndimage import distance_transform_edt
    # Looser threshold: the dark outline blended with magenta comes out dark purple. Room art has no purple.
    mag = (rgb[..., 0] - rgb[..., 1] > 30) & (rgb[..., 2] - rgb[..., 1] > 30)
    if mag.any():
        _, (iy, ix) = distance_transform_edt(mag, return_indices=True)
        a[mag] = a[iy[mag], ix[mag]]
else:
    a[is_magenta(rgb)] = [0, 0, 0, 0]
a[:, :, 3] = np.where(a[:, :, 3] > 127, 255, 0)
opaque = a[:, :, 3] > 0
# Rooms are cropped to their frame, so they have no magenta fringe; cool greys would be false hits.
tint = np.zeros_like(opaque) if size else opaque & (rgb[..., 2] > rgb[..., 1] + 10) & (rgb[..., 0] > rgb[..., 1] + 10) & (rgb.sum(-1) < 200)
if tint.any():
    ok = a[opaque & ~tint][:, :3].astype(int)
    a[tint, :3] = ok[ok.sum(1).argmin()]
if size:
    a[:, :, 3] = 255  # a room is a solid rectangle
im = Image.fromarray(a)
if not size:
    im = im.crop(im.getbbox())
im.save(dst)
print(json.dumps({"file": dst, "grid": how, "step": round(step_x, 2), "size": im.size,
                  "colours": len(im.getcolors(1 << 20)), "tint_fixed": int(tint.sum())}))
