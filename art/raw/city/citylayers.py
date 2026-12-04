"""Flat front-elevation city layers at 1x (drawn at 2x in game): 32 px per storey, tile at W."""
import numpy as np
from PIL import Image
S = 32                                   # storey height at 1x (64 world px)
HOR, TOP = np.array([0x8f, 0xd0, 0xff], float), np.array([0x0a, 0x5c, 0xe8], float)
def sky_at(h_world):                     # in-game sky colour at a world height above the horizon
    f = np.clip(h_world / 290.0, 0, 1)
    return HOR * (1 - f) + TOP * f
hx = lambda s: np.array([int(s[i:i + 2], 16) for i in (0, 2, 4)], float)

class Layer:
    def __init__(s, W, H):
        s.W, s.H = W, H
        s.rgb = np.zeros((H, W, 3)); s.a = np.zeros((H, W), bool); s.glow = np.zeros((H, W), bool)
    def rect(s, x, y0, w, h, col, glow=False):        # x in px, y0 = height of bottom edge above ground, h tall
        xs = np.arange(x, x + w) % s.W
        r0, r1 = s.H - (y0 + h), s.H - y0
        s.rgb[max(r0, 0):r1, xs] = col; s.a[max(r0, 0):r1, xs] = True; s.glow[max(r0, 0):r1, xs] = glow
    def finish(s, haze, path):
        out = np.zeros((s.H, s.W, 4), np.uint8)
        for r in range(s.H):
            storey = (s.H - 1 - r) // S                      # haze constant within each storey band
            sk = sky_at((storey + 0.5) * S * 2)
            k = np.where(s.glow[r], haze * 0.45, haze)[:, None]   # lit windows cut through the haze a little
            out[r, :, :3] = np.clip(s.rgb[r] * (1 - k) + sk * k, 0, 255).round()
        out[..., 3] = np.where(s.a, 255, 0); out[~s.a] = 0
        Image.fromarray(out).save(path)
        return out

# ---------------- city_mid: 3–9 storey blocks side by side ----------------
M = Layer(1024, 320)
FAC = [hx("8e8f94"), hx("6c6f77"), hx("a39a92"), hx("a5a6aa"), hx("60646c"), hx("9a948e")]
WIN, MULL, LIT, CAP = hx("575c65"), hx("6f747c"), hx("f2c77a"), -18
blocks = [(112, 5, 0, "tank"), (144, 8, 1, None), (96, 3, 2, None), (160, 9, 3, "box"), (128, 6, 2, "tank"),
          (80, 4, 4, None), (128, 7, 3, "box"), (96, 3, 5, None), (80, 5, 0, "tank")]
lit = {(1, 5, 3), (3, 6, 1), (4, 2, 4), (6, 3, 0), (0, 2, 1), (8, 3, 2), (2, 1, 2)}   # (block, storey, column)
x = 0
for bi, (w, n, ci, roof) in enumerate(blocks):
    fac = FAC[ci]; H = n * S
    M.rect(x, 0, w, H + 3, fac)
    M.rect(x, H, w, 3, fac + CAP)                        # parapet cap
    pitch = 18; cols = (w - 14) // pitch; gx = x + (w - (cols * pitch - 6)) // 2
    for st in range(n):
        base = st * S
        M.rect(x, base + S - 1, w, 1, fac - 8)           # floor line
        if st == 0:                                      # ground floor: shopfront and door
            M.rect(x + 6, 4, w - 12, 18, WIN); M.rect(x + w // 2 - 5, 0, 10, 22, MULL - 10)
            for k in range(x + 6 + 16, x + w - 6, 16): M.rect(k, 4, 1, 18, MULL)
            continue
        for c in range(cols):
            wx = gx + c * pitch
            M.rect(wx, base + 9, 12, 14, LIT if (bi, st, c) in lit else WIN, (bi, st, c) in lit)
            M.rect(wx + 6, base + 9, 1, 14, MULL)        # two-pane mullion
            M.rect(wx - 1, base + 8, 14, 1, fac - 14)    # flat sill line above (lintel)
    if roof == "tank":
        tx = x + w // 3; M.rect(tx, H + 3, 2, 8, hx("4e4a4a")); M.rect(tx + 14, H + 3, 2, 8, hx("4e4a4a"))
        M.rect(tx - 1, H + 11, 18, 12, hx("5a5555")); M.rect(tx + 1, H + 23, 14, 2, hx("4e4a4a"))
    elif roof == "box":
        M.rect(x + w // 2 - 12, H + 3, 24, 12, fac - 22)
    x += w
mid = M.finish(0.45, "out/city_mid.png")

# ---------------- city_far: sparse downtown ----------------
F = Layer(1024, 800)
BODY = hx("7f8ea6")
def tower(x, w, storeys, tiers=(), spire=0):
    H = storeys * S
    F.rect(x, 0, w, H, BODY)
    for st in range(storeys):
        F.rect(x, st * S + 10, w, 10, BODY - 7)          # faint glazing ribbon
        F.rect(x, st * S + S - 1, w, 1, BODY + 9)        # faint floor band
    top = H
    for inset, rows in tiers:                            # stepped crown, flat
        F.rect(x + inset, top, w - 2 * inset, rows, BODY); F.rect(x + inset, top + rows - 1, w - 2 * inset, 1, BODY + 9); top += rows
    if spire: F.rect(x + w // 2 - 1, top, 2, spire, BODY)
    return top + spire
F.rect(0, 0, 1024, 2 * S, BODY - 4)                      # low continuous band, 2 storeys
for st in range(2): F.rect(0, st * S + S - 1, 1024, 1, BODY + 5)
tops = {}
tops["A"] = tower(40, 64, 15, ((8, 12), (20, 12)))               # 15 storeys + crown
tops["B"] = tower(170, 48, 8)
tops["C"] = tower(300, 80, 21, ((8, 32), (18, 32), (28, 32)), 28)  # roof tiers reach 24 storeys, spire above
tops["D"] = tower(500, 80, 18, ((10, 16), (24, 14)))
tops["E"] = tower(640, 48, 9)
tops["F"] = tower(770, 48, 10)
tops["G"] = tower(900, 56, 13, ((8, 14), (18, 14)), 12)
far = F.finish(0.65, "out/city_far.png")
print({k: round(v / S, 1) for k, v in tops.items()})
for n, a in (("mid", mid), ("far", far)):
    print(n, a.shape[1], a.shape[0], "bottom opaque", bool((a[-1, :, 3] == 255).all()), "colours", len(np.unique(a.reshape(-1, 4), axis=0)))
