"""Build the Hostile Takeover foundation, ground tile and sky tile from the raw image-model PNGs.

Usage:
  python -I takeover_assets.py <pixelfixer/python dir> <raw dir> <out dir>

Reads foundation.png, ground.png and sky.png from <raw dir> and writes the same names to <out dir>,
all at true 1x pixel resolution, RGBA with binary alpha:
  foundation.png  the slab and its rebar stubs, forced to exactly 192 px wide (3 grid cells of 64)
  ground.png      the grass strip at its native grid, transparent above the grass, seamless left to right
  sky.png         the sky at its native grid, seamless left to right, clouds kept whole

Why not pipeline.py: its --size mode is for solid room frames, so it paints the magenta around the
rebar stubs opaque, and its tint fix turns the slab's own dark-purple outline brown. Here each true
pixel is the median of the middle of its cell, so blends at cell borders (magenta fringes, blur)
never become a colour. Seams are made by cutting the strip where a later column matches an earlier
one and swapping from one to the other over a few columns with a 4x4 ordered dither, so every pixel
is still an original palette colour.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

fixer, raw, out = sys.argv[1:]
sys.path.insert(0, fixer)
from pixelfixer import detect  # noqa: E402
from pixelfixer.reconstruct import reconstruct  # noqa: E402

raw, out = Path(raw), Path(out)
out.mkdir(parents=True, exist_ok=True)
BAYER = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16 + 1 / 32


def is_magenta(rgb):
    rgb = rgb.astype(int)
    return (rgb[..., 0] - rgb[..., 1] > 50) & (rgb[..., 2] - rgb[..., 1] > 50)


def sample(rgb, x0, y0, sx, sy, cols, rows, inner=0.5):
    """One colour per cell: median of the middle `inner` fraction of each cell."""
    h, w = rgb.shape[:2]
    res = np.zeros((rows, cols, 3), np.uint8)
    for j in range(rows):
        cy = y0 + (j + 0.5) * sy
        ya, yb = int(np.clip(round(cy - sy * inner / 2), 0, h - 1)), int(np.clip(round(cy + sy * inner / 2), 1, h))
        for i in range(cols):
            cx = x0 + (i + 0.5) * sx
            xa, xb = int(np.clip(round(cx - sx * inner / 2), 0, w - 1)), int(np.clip(round(cx + sx * inner / 2), 1, w))
            res[j, i] = np.median(rgb[ya:max(yb, ya + 1), xa:max(xb, xa + 1)].reshape(-1, 3), axis=0)
    return res


def quantise(rgb, tol=10):
    """Merge near-identical colours (compression noise) into the most common one of each group."""
    flat = rgb.reshape(-1, 3).astype(int)
    cols, inv, counts = np.unique(flat, axis=0, return_inverse=True, return_counts=True)
    centres = []
    for c in cols[np.argsort(-counts)]:
        if not centres or np.abs(np.array(centres) - c).max(1).min() > tol:
            centres.append(c)
    centres = np.array(centres)
    nearest = ((cols[:, None] - centres[None]) ** 2).sum(-1).argmin(1)
    return centres[nearest][inv.ravel()].reshape(rgb.shape).astype(np.uint8)


def native(rgb):
    """Rebuild an image on its detected pixel grid with the fixer (cuts snap to local edges)."""
    a = np.dstack([rgb, np.full(rgb.shape[:2], 255, np.uint8)])
    r = detect(a)
    out = reconstruct(a, r["step_x"], r["step_y"], r["cols"], r["rows"])
    return np.array(Image.fromarray(out).convert("RGB")), (r["step_x"], r["step_y"])


def seamless(img, a, b, fade):
    """Columns a..b-1, where the first `fade` columns dither from img[b+i] (what follows the end) to img[a+i]."""
    tile = img[:, a:b].copy()
    k = (np.arange(fade) + 1) / (fade + 1)
    yy, xx = np.mgrid[0:img.shape[0], 0:fade]
    keep = BAYER[yy % 4, xx % 4] < k[None, :]
    tile[:, :fade] = np.where(keep[..., None], img[:, a:a + fade], img[:, b:b + fade])
    return tile


def best_cut(img, lo_a, hi_a, min_len, fade, weight=None):
    """Pick a, b so the columns from b onward look most like the columns from a onward."""
    f = img.astype(int) if img.shape[-1] == 3 else img[..., :3].astype(int) * (img[..., 3:] > 0)
    best = None
    for a in range(lo_a, hi_a):
        for b in range(a + min_len, img.shape[1] - fade - 2):
            d = np.abs(f[:, b - 2:b + fade] - f[:, a - 2:a + fade]).sum(-1)
            if weight is not None:
                d = d * weight[:, None]
            s = d.sum()
            if best is None or s < best[0]:
                best = (s, a, b)
    return best[1], best[2]


def rgba(rgb, alpha):
    return np.dstack([rgb, np.where(alpha, 255, 0).astype(np.uint8)])


# ---------- foundation: exactly 192 px wide ----------
src = np.array(Image.open(raw / "foundation.png").convert("RGB"))
ys, xs = np.nonzero(~is_magenta(src))
crop = src[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
step = crop.shape[1] / 192
rows = round(crop.shape[0] / step)
f = quantise(sample(crop, 0, 0, step, crop.shape[0] / rows, 192, rows))
alpha = ~is_magenta(f)
# The outline is one dark purple; cells on its magenta side come out a shade lighter. Unify them.
fi = f.astype(int)
dark = alpha & (fi.sum(-1) < 200) & (fi[..., 0] > fi[..., 1] + 10) & (fi[..., 2] > fi[..., 1] + 10)
cols, counts = np.unique(f[dark], axis=0, return_counts=True)
f[dark] = cols[counts.argmax()]
im = Image.fromarray(rgba(f, alpha))
im = im.crop(im.getbbox())
im.save(out / "foundation.png")
print("foundation", im.size, "colours", len(im.getcolors()), "step %.2f" % step)

# ---------- ground: native grid, transparent above the grass, seamless ----------
src = np.array(Image.open(raw / "ground.png").convert("RGB"))
g, (sx, sy) = native(src)
g = quantise(g)
alpha = ~is_magenta(g)
ys = np.nonzero(alpha.any(1))[0]
g, alpha = g[ys.min():ys.max() + 1], alpha[ys.min():ys.max() + 1]
g4 = rgba(g, alpha)
FADE = 6
# Weight the grass rows most: the soil is noisy and dithers over fine, broken grass tufts do not.
w = np.where(np.arange(g.shape[0]) < g.shape[0] * 0.45, 4.0, 1.0)
a, b = best_cut(g4, 4, 40, int(g.shape[1] * 0.75), FADE, w)
tile = seamless(g4, a, b, FADE)
tile[..., 3] = np.where(tile[..., 3] > 0, 255, 0)
# Grass tips that blended with the magenta come out tan/pink: reddish, not the yellow flowers (low blue).
# Give each the commonest clean neighbour colour (they all sit on green).
t = tile.astype(int)
top = np.arange(t.shape[0])[:, None] < 12
fringe = (t[..., 3] > 0) & (t[..., 0] > t[..., 1] * 1.05) & (t[..., 2] > 40) & top
for y, x in zip(*np.nonzero(fringe)):
    nb = [tuple(t[j, i, :3]) for j in range(y - 1, y + 2) for i in range(x - 1, x + 2)
          if 0 <= j < t.shape[0] and 0 <= i < t.shape[1] and t[j, i, 3] and not fringe[j, i]]
    if nb:
        tile[y, x, :3] = max(set(nb), key=nb.count)
    else:
        tile[y, x, 3] = 0
Image.fromarray(tile).save(out / "ground.png")
tops = np.argmax(tile[..., 3] > 0, axis=0)
full = np.nonzero((tile[..., 3] > 0).mean(1) == 1)[0][0]
print("ground", tile.shape[1], "x", tile.shape[0], "step %.2f %.2f" % (sx, sy), "cut", a, b,
      "column tops median", int(np.median(tops)), "first fully solid row", full)

# ---------- sky: native grid, seamless, clouds whole ----------
src = np.array(Image.open(raw / "sky.png").convert("RGB"))
s, (sx, sy) = native(src)
s = quantise(s)
# Clouds are the near-white pixels; only cut and fade inside columns that have none.
cloud = (s.astype(int).min(-1) > 200).any(0)
clear = np.nonzero(~cloud)[0]
FADE = 16
first_cloud = np.nonzero(cloud)[0][0]
last_cloud = np.nonzero(cloud)[0][-1]
assert first_cloud > FADE + 4 and s.shape[1] - last_cloud > FADE + 4, "no cloud-free room for the seam"
a, b = best_cut(s, 2, first_cloud - FADE, int(s.shape[1] * 0.85), FADE)
assert not cloud[a:a + FADE].any() and not cloud[b:b + FADE].any()
tile = seamless(s, a, b, FADE)
Image.fromarray(rgba(tile, np.ones(tile.shape[:2], bool))).save(out / "sky.png")
hexs = lambda row: sorted({"#%02x%02x%02x" % tuple(p) for p in row})  # noqa: E731
print("sky", tile.shape[1], "x", tile.shape[0], "step %.2f %.2f" % (sx, sy), "cut", a, b,
      "top row", hexs(tile[0]), "bottom row", hexs(tile[-1]))
