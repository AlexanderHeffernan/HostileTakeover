"""Finish room modules and sprites: identical shells, transparent frame, team-colour masks.

Usage:
  python -I rooms.py <raw_dir> <out_dir>

<raw_dir> holds pipeline.py outputs: shell.png (64x64), lobby, cubicles, frame, recruiting,
mailroom, security, staff, staff_strip (from frames.py) and parcel.
Writes <out_dir>/rooms/<name>.png + <name>_team.png and <out_dir>/sprites/{staff,staff_strip,parcel}
(+ _team). Prints the shell thickness and the barrel muzzle points as JSON.

Shell: the top TOP rows, bottom BOT rows and SIDE columns at each end are copied from shell.png.
Wider rooms repeat the shell's middle columns between its real end caps.
Exceptions: mailroom/security keep their own right-pillar pixels in the barrel rows; lobby keeps
its own bottom edge; frame's interior is keyed to transparent except the orange bracing and flag.

Team colour: saturated cyan pixels (hue ~170-205, g and b well above r) go to <name>_team.png as
grey max(g,b), alpha 255; in the base they become neutral grey at their luma.
"""
import json
import os
import sys

import numpy as np
from PIL import Image

raw, out = sys.argv[1:]
TOP, BOT, SIDE = 4, 6, 4
BARREL = {"mailroom": (22, 36), "security": (20, 26)}  # rows the barrel crosses the right pillar
load = lambda n: np.array(Image.open(os.path.join(raw, n + ".png")).convert("RGBA"))
save = lambda a, p: (os.makedirs(os.path.dirname(p), exist_ok=True), Image.fromarray(a).save(p))
shell = load("shell")


def shell_of(w):
    mid = shell[:, SIDE:64 - SIDE]
    reps = -(-(w - 2 * SIDE) // mid.shape[1])
    body = np.concatenate([mid] * reps, 1)[:, :w - 2 * SIDE]
    return np.concatenate([shell[:, :SIDE], body, shell[:, 64 - SIDE:]], 1)


def hsv(a):
    rgb = a[..., :3].astype(float) / 255
    mx, mn = rgb.max(-1), rgb.min(-1)
    d = np.where(mx - mn == 0, 1, mx - mn)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    h = np.where(mx == r, (g - b) / d % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) * 60
    s = np.where(mx == 0, 0, (mx - mn) / np.where(mx == 0, 1, mx))
    return h, s, mx


def split_team(a):
    h, s, v = hsv(a)
    c = a.astype(int)
    cyan = (a[..., 3] > 0) & (h >= 170) & (h <= 210) & (s > 0.4) & (v > 0.3) \
        & (np.minimum(c[..., 1], c[..., 2]) - c[..., 0] > 50)
    team = np.zeros_like(a)
    team[cyan, :3] = np.maximum(c[..., 1], c[..., 2])[cyan, None]
    team[cyan, 3] = 255
    base = a.copy()
    luma = (0.299 * c[..., 0] + 0.587 * c[..., 1] + 0.114 * c[..., 2]).astype(np.uint8)
    base[cyan, :3] = luma[cyan, None]
    return base, team


info = {"shell_px": {"top": TOP, "bottom": BOT, "side": SIDE}, "muzzle": {}}
for name in ["lobby", "cubicles", "frame", "recruiting", "mailroom", "security"]:
    a = load(name)
    w = a.shape[1]
    sh = shell_of(w)
    if name == "frame":
        h, s, v = hsv(a)
        brace = ((h < 30) | (h > 340)) & (s > 0.45) & (v > 0.45)
        flag = (h >= 170) & (h <= 210) & (s > 0.4) & (v > 0.3)
        keep = (brace | flag) & (a[..., 3] > 0)
        a[~keep] = 0
    keep_bottom = name == "lobby"
    a[:TOP] = sh[:TOP]
    if not keep_bottom:
        a[64 - BOT:] = sh[64 - BOT:]
    prow = np.ones(64, bool)
    if keep_bottom:
        prow[64 - BOT:] = False
    a[prow, :SIDE] = sh[prow, :SIDE]
    rrow = prow.copy()
    if name in BARREL:
        y0, y1 = BARREL[name]
        rrow[y0:y1] = False
        diff = np.abs(a[y0:y1, w - SIDE:, :3].astype(int) - sh[y0:y1, w - SIDE:, :3]).sum(-1).max(1)
        ys = np.where(diff > 120)[0] + y0  # barrel rows: where the pillar is overdrawn
        info["muzzle"][name] = [w - 1, int(round(ys.mean()))]
    a[rrow, w - SIDE:] = sh[rrow, w - SIDE:]
    base, team = split_team(a)
    save(base, f"{out}/rooms/{name}.png")
    save(team, f"{out}/rooms/{name}_team.png")

for name in ["staff", "staff_strip", "parcel"]:
    base, team = split_team(load(name))
    save(base, f"{out}/sprites/{name}.png")
    save(team, f"{out}/sprites/{name}_team.png")
print(json.dumps(info))
