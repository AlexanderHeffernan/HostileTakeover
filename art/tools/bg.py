"""Hero background + title, all procedural pixel art at true 1x. Storey = 32 px (64 world px at 2x)."""
import numpy as np
from PIL import Image
S = 32
HOR, TOP = np.array([0x8f, 0xd0, 0xff], float), np.array([0x0a, 0x5c, 0xe8], float)
def sky_at(hw): f = np.clip(hw / 290.0, 0, 1); return HOR * (1 - f) + TOP * f
C = lambda *v: np.array(v, float)
rng = np.random.default_rng(11)

class Canvas:
    def __init__(s, W, H): s.W, s.H = W, H; s.rgb = np.zeros((H, W, 3)); s.a = np.zeros((H, W), bool); s.k = np.zeros((H, W))
    def rect(s, x, y0, w, h, col, haze_scale=1.0):        # y0 = bottom edge height above ground
        if w <= 0 or h <= 0: return
        xs = np.arange(x, x + w) % s.W; r0, r1 = max(s.H - (y0 + h), 0), s.H - y0
        s.rgb[r0:r1, xs] = col; s.a[r0:r1, xs] = True; s.k[r0:r1, xs] = haze_scale
    def px(s, x, y, col, hs=1.0):
        x %= s.W; r = s.H - 1 - y
        if 0 <= r < s.H: s.rgb[r, x] = col; s.a[r, x] = True; s.k[r, x] = hs
    def outline(s, f=0.72):
        a = s.a; edge = a & ~(np.roll(a, 1, 0) & np.roll(a, -1, 1) & np.roll(a, 1, 1)); edge[0] = a[0]
        s.rgb[edge] *= f
    def finish(s, haze, path, step=True):
        out = np.zeros((s.H, s.W, 4), np.uint8)
        for r in range(s.H):
            hgt = s.H - 1 - r; band = (hgt // S + 0.5) * S if step else hgt
            k = (haze * s.k[r])[:, None]
            sk = sky_at(band * 2) if s.H < 500 else 0.55 * sky_at(band * 2) + 0.45 * np.array([0xb4, 0xc8, 0xe6], float)
            out[r, :, :3] = np.clip(s.rgb[r] * (1 - k) + sk * k, 0, 255).round()
        out[..., 3] = np.where(s.a, 255, 0); out[~s.a] = 0
        Image.fromarray(out).save(path); return out

# ============================ city_mid ============================
M = Canvas(1024, 352)
PAL = dict(brick=C(170, 96, 76), terra=C(200, 128, 88), sand=C(214, 188, 142), sage=C(140, 166, 136), teal=C(100, 140, 150),
           mauve=C(166, 140, 158), cream=C(198, 190, 174), ochre=C(204, 162, 92))
GLASS, GLASS_HI, LIT, LIT_HI, CURT = C(66, 82, 108), C(122, 144, 176), C(255, 210, 132), C(255, 238, 196), C(206, 178, 140)
AWN = [C(196, 70, 60), C(60, 140, 110), C(60, 100, 170), C(214, 150, 50)]
#            width storeys palette  window  roof
blocks = [(96, 5, "brick", "B", ("ac",)), (136, 8, "teal", "C", ("sign", "ac")), (88, 4, "sand", "A", ("tank",)),
          (120, 10, "cream", "A", ("antenna", "ac")), (104, 6, "terra", "B", ("ac", "ac")), (80, 4, "sage", "B", ("tank",)),
          (128, 7, "mauve", "C", ("bulk", "ac")), (88, 5, "ochre", "A", ("sign",)), (96, 9, "brick", "B", ("tank", "antenna")),
          (88, 6, "sage", "C", ("ac",))]
assert sum(b[0] for b in blocks) == 1024
def window(x, y, w, h, kind):
    if kind == "lit": M.rect(x, y, w, h, LIT, 0.35); M.rect(x, y + h - 2, w, 2, LIT_HI, 0.35); return
    M.rect(x, y, w, h, GLASS); M.rect(x, y + h - 2, w, 1, GLASS_HI); M.rect(x, y + h - 1, 2, 1, GLASS_HI)
    if kind == "curt": M.rect(x, y + h // 2, w, h - h // 2 - 2, CURT)
x = 0
for bi, (w, n, pal, ws, roof) in enumerate(blocks):
    fac = PAL[pal]; dark, light = fac * 0.78, np.minimum(fac * 1.14, 255); H = n * S
    M.rect(x, 0, w, H, fac)
    for st in range(1, n): M.rect(x, st * S, w, 1, light)                  # belt course at each floor line
    # ground floor: shopfront, awning, door
    M.rect(x + 4, 0, w - 8, 20, GLASS); M.rect(x + 4, 18, w - 8, 2, GLASS_HI)
    for k in range(x + 4 + 14, x + w - 6, 14): M.rect(k, 0, 1, 20, dark)
    dx = x + w // 2 - 5; M.rect(dx, 0, 10, 18, dark); M.rect(dx + 1, 0, 8, 16, C(90, 70, 60))
    ac = AWN[bi % 4]
    for k in range(x + 2, x + w - 2):
        M.rect(k, 21, 1, 6, ac if ((k - x) // 4) % 2 == 0 else C(240, 232, 220))
    M.rect(x + 2, 20, w - 4, 1, ac * 0.7)
    # upper floors
    for st in range(1, n):
        y = st * S
        if ws == "A":                                                         # paired office windows
            pitch = 20; cols = (w - 8) // pitch; gx = x + (w - cols * pitch) // 2 + 3
            for c in range(cols):
                kind = "lit" if rng.random() < 0.06 else "curt" if rng.random() < 0.12 else "g"
                window(gx + c * pitch, y + 8, 14, 16, kind); M.rect(gx + c * pitch + 7, y + 8, 1, 16, dark)
                M.rect(gx + c * pitch - 1, y + 7, 16, 1, light)              # sill
        elif ws == "B":                                                       # tall apartment windows with sills and lintels
            pitch = 16; cols = (w - 8) // pitch; gx = x + (w - cols * pitch) // 2 + 4
            for c in range(cols):
                kind = "lit" if rng.random() < 0.07 else "curt" if rng.random() < 0.2 else "g"
                window(gx + c * pitch, y + 6, 8, 19, kind)
                M.rect(gx + c * pitch - 1, y + 5, 10, 1, light); M.rect(gx + c * pitch - 1, y + 25, 10, 2, dark)
        else:                                                                 # ribbon windows
            M.rect(x + 5, y + 10, w - 10, 13, GLASS); M.rect(x + 5, y + 21, w - 10, 1, GLASS_HI)
            for k in range(x + 5, x + w - 5, 9): M.rect(k, y + 10, 1, 13, dark)
            for _ in range(int(rng.integers(0, 2))):
                lx = x + 6 + 9 * int(rng.integers(0, (w - 14) // 9)); M.rect(lx, y + 10, 8, 13, LIT, 0.35)
    # cornice
    M.rect(x, H, w, 4, fac); M.rect(x, H + 3, w, 1, light); M.rect(x, H, w, 1, dark)
    for k in range(x + 2, x + w - 2, 4): M.rect(k, H - 2, 2, 2, dark)       # dentils
    top = H + 4
    # roof furniture, flat side-on
    slots = np.linspace(x + 10, x + w - 34, len(roof)).astype(int)
    for sx, item in zip(slots, roof):
        if item == "ac":
            M.rect(sx, top, 22, 10, C(176, 178, 182)); M.rect(sx, top + 9, 22, 1, C(206, 208, 212))
            for k in range(3): M.rect(sx + 3 + 6 * k, top + 2, 4, 6, C(98, 102, 110))
        elif item == "tank":
            for lx in (sx + 2, sx + 17): M.rect(lx, top, 2, 10, C(80, 70, 66))
            M.rect(sx + 1, top + 4, 18, 1, C(80, 70, 66))
            M.rect(sx, top + 10, 20, 16, C(150, 104, 72)); M.rect(sx, top + 14, 20, 1, C(96, 66, 48)); M.rect(sx, top + 21, 20, 1, C(96, 66, 48))
            for k in range(6): M.rect(sx + k, top + 26 + k, 20 - 2 * k, 1, C(110, 80, 60))
        elif item == "antenna":
            M.rect(sx + 10, top, 2, 34, C(90, 94, 104)); M.rect(sx + 4, top + 20, 14, 1, C(90, 94, 104)); M.px(sx + 10, top + 34, C(255, 80, 70), 0.3); M.px(sx + 11, top + 34, C(255, 80, 70), 0.3)
        elif item == "bulk":
            M.rect(sx, top, 18, 14, fac * 0.92); M.rect(sx, top + 13, 18, 1, light); M.rect(sx + 6, top, 6, 10, C(90, 70, 60))
        elif item == "sign":                                                 # rooftop billboard: posts + panel with a simple graphic
            for lx in (sx + 2, sx + 26): M.rect(lx, top, 2, 8, C(80, 84, 92))
            M.rect(sx - 4, top + 8, 40, 18, C(236, 230, 214)); M.rect(sx - 4, top + 8, 40, 1, C(120, 110, 100)); M.rect(sx - 4, top + 25, 40, 1, C(120, 110, 100))
            M.rect(sx - 4, top + 8, 1, 18, C(120, 110, 100)); M.rect(sx + 35, top + 8, 1, 18, C(120, 110, 100))
            if bi == 1:   # rising chart
                for i, hh in enumerate([4, 6, 5, 9, 12]): M.rect(sx + 2 + 6 * i, top + 11, 4, hh, C(60, 150, 100))
            else:         # coffee cup
                M.rect(sx + 8, top + 11, 12, 10, C(200, 80, 64)); M.rect(sx + 20, top + 14, 3, 5, C(200, 80, 64)); M.rect(sx + 9, top + 20, 10, 1, C(240, 240, 240))
    x += w
M.outline(0.74)
mid = M.finish(0.24, "out/city_mid.png", step=False)

# ============================ city_far ============================
F = Canvas(1024, 800)
TONES = [C(150, 162, 182), C(166, 170, 184), C(140, 156, 176), C(172, 166, 176), C(156, 168, 172)]
def tower(x, tiers, tone, crown=None, style="grid"):
    """tiers: list of (width, storeys) from the ground up, each centred on the first."""
    base = TONES[tone]; cx = x + tiers[0][0] // 2; y = 0
    for w, n in tiers:
        lx = cx - w // 2; F.rect(lx, y, w, n * S, base)
        for st in range(n):
            yy = y + st * S; F.rect(lx, yy + S - 1, w, 1, base * 1.07)            # floor band
            if style == "grid":
                for k in range(lx + 3, lx + w - 3, 6):
                    F.rect(k, yy + 12, 2, 2, base * 0.9); F.rect(k, yy + 22, 2, 2, base * 0.9)
                    if rng.random() < 0.012: F.rect(k, yy + 12, 2, 2, C(255, 236, 170), 0.6)
            else:   # curtain wall: vertical mullions + one dark ribbon
                F.rect(lx + 2, yy + 10, w - 4, 10, base * 0.92)
                for k in range(lx + 4, lx + w - 3, 5): F.rect(k, yy + 2, 1, 28, base * 1.05)
                if rng.random() < 0.05: F.rect(lx + 2 + 5 * int(rng.integers(0, max(1, (w - 6) // 5))), yy + 10, 3, 3, C(255, 236, 170), 0.6)
        F.rect(lx, y + n * S - 3, w, 3, base * 1.1)                                # parapet cap
        y += n * S
    w = tiers[-1][0]; lx = cx - w // 2
    if crown == "spire":
        for i, (ww, hh) in enumerate([(w - 8, 10), (w - 18, 10), (w - 28, 12)]):
            if ww > 2: F.rect(cx - ww // 2, y, ww, hh, base * 1.04); y += hh
        F.rect(cx - 1, y, 2, 46, base * 1.05); F.rect(cx - 2, y, 4, 8, base)
    elif crown == "deco":
        for k in range(0, w // 2 - 2, 3): F.rect(lx + k, y, w - 2 * k, 3, base * (1.0 + 0.02 * (k % 2))); y += 3
        F.rect(cx - 1, y, 2, 14, base)
    elif crown == "antenna":
        F.rect(lx + w // 4, y, 2, 40, base * 0.95); F.rect(lx + 3 * w // 4, y, 2, 28, base * 0.95)
        F.px(lx + w // 4, y + 40, C(255, 120, 110), 0.5)
    elif crown == "tank":
        sx = lx + w // 2 - 9
        for k in (sx + 2, sx + 14): F.rect(k, y, 2, 8, base * 0.8)
        F.rect(sx, y + 8, 18, 14, base * 0.88); [F.rect(sx + k, y + 22 + k, 18 - 2 * k, 1, base * 0.8) for k in range(5)]
    elif crown == "gable":
        for k in range(0, w // 2): F.rect(lx + k, y + k, w - 2 * k, 1, base * 1.03)
    elif crown == "twin":
        F.rect(lx + 4, y, 10, 20, base); F.rect(lx + w - 14, y, 10, 20, base); F.rect(lx + 8, y + 20, 2, 18, base); F.rect(lx + w - 10, y + 20, 2, 18, base)
F.rect(0, 0, 1024, 3 * S, TONES[0] * 0.96)
for st in range(3):
    F.rect(0, st * S + S - 1, 1024, 1, TONES[0] * 1.04)
    for k in range(3, 1024, 7): F.rect(k, st * S + 12, 2, 2, TONES[0] * 0.9)
tower(18, [(70, 9)], 2, "tank")
tower(110, [(96, 14), (76, 4), (56, 2)], 1, "deco")
tower(226, [(60, 12)], 3, "antenna", "curtain")
tower(306, [(112, 16), (88, 4), (64, 2)], 0, "spire")          # landmark: 22 storeys + crown and spire ≈ 25
tower(440, [(64, 8)], 4, "gable")
tower(522, [(84, 19)], 2, "twin", "curtain")
tower(624, [(58, 10)], 1, "tank")
tower(700, [(100, 13), (72, 3)], 3, "deco")
tower(824, [(70, 17)], 0, "antenna", "curtain")
tower(912, [(84, 11), (60, 2)], 4, "spire")
F.outline(0.9)
far = F.finish(0.5, "out/city_far.png")

# ============================ cloud deck ============================
CW, CH = 512, 96
CL = [C(0xfe, 0xfe, 0xfe), C(0xe3, 0xf3, 0xfd), C(0xd1, 0xeb, 0xfd), C(0xbc, 0xe2, 0xfd), C(0x9c, 0xd5, 0xfc)]
cl = np.zeros((CH, CW, 4), np.uint8); X = np.arange(CW)
def puffs(n, rmin, rmax, base_y, jitter, seed):
    r_ = np.random.default_rng(seed); xs = np.linspace(0, CW, n, endpoint=False) + r_.uniform(-jitter, jitter, n)
    return [(cx, base_y + r_.uniform(-6, 6), r_.uniform(rmin, rmax)) for cx in xs]
def draw_layer(ps, shade):
    for cx, cy, r in ps:
        for x in range(CW):
            dx = min(abs(x - cx), CW - abs(x - cx))
            if dx >= r: continue
            top = int(round(cy - np.sqrt(r * r - dx * dx)))
            for y in range(max(top, 0), CH):
                d = (y - top) / r                                        # depth below this puff's top
                side = dx / r
                i = 0 if d < 0.18 and side < 0.75 else 1 if d < 0.55 else 2 if d < 0.95 else 3
                i = min(i + shade, 4)
                cl[y, x, :3] = CL[i]; cl[y, x, 3] = 255
draw_layer(puffs(9, 26, 36, 70, 14, 1), 1)              # back row, a step darker
draw_layer(puffs(13, 15, 24, 82, 10, 2), 0)             # front row, brightest
cl[CH - 20:, :, :3] = np.where(cl[CH - 20:, :, 3:] > 0, cl[CH - 20:, :, :3], CL[2].astype(np.uint8)); cl[CH - 20:, :, 3] = 255
cl[CH - 6:, :, :3] = CL[3].astype(np.uint8)
top = np.where(cl[..., 3].any(1))[0][0]; Image.fromarray(cl[max(top - 1, 0):]).save("out/sky/cloud_deck.png")

# ============================ moon ============================
N = 64; yy, xx = np.mgrid[0:N, 0:N] + 0.5; R = 30.5; c0 = N / 2
dist = np.hypot(xx - c0, yy - c0); disc = dist <= R
moon = np.zeros((N, N, 4), np.uint8)
base = np.zeros((N, N, 3)) + C(230, 232, 220)
maria = [(24, 26, 9), (36, 22, 7), (40, 38, 8), (28, 40, 6)]
for mx, my, mr in maria: base[np.hypot(xx - mx, yy - my) < mr] = C(204, 208, 198)
limb = disc & ((xx - c0) * 0.6 + (yy - c0) * 0.8 > 0) & (dist > R - 4)                         # night-side limb
base[limb] *= 0.9
for kx, ky, kr in [(20, 16, 4), (44, 30, 5), (30, 48, 3.5), (14, 34, 3), (48, 46, 3), (34, 32, 2.5), (40, 12, 2.5), (22, 52, 2)]:
    d = np.hypot(xx - kx, yy - ky); fl = d < kr
    base[fl] = C(192, 196, 186)
    rim_dark = fl & (d > kr - 1.6) & ((xx - kx) + (yy - ky) < 0)                               # shadowed upper-left inner wall
    rim_lit = (d >= kr) & (d < kr + 1.2) & ((xx - kx) + (yy - ky) > 0)                          # sunlit lower-right rim
    base[rim_dark] = C(160, 164, 158); base[rim_lit & disc] = C(246, 246, 238)
moon[disc, :3] = base[disc].round(); moon[disc, 3] = 255
edge = disc & ~(np.roll(disc, 1, 0) & np.roll(disc, -1, 0) & np.roll(disc, 1, 1) & np.roll(disc, -1, 1))
moon[edge, :3] = [108, 112, 124]
Image.fromarray(moon).save("out/sky/moon.png")

# ============================ satellite (faces right) ============================
sat = np.zeros((16, 32, 4), np.uint8)
def P(x, y, w, h, col): sat[y:y + h, x:x + w, :3] = col; sat[y:y + h, x:x + w, 3] = 255
OL = (22, 24, 34)
for px0 in (0, 22):                                     # solar panels: frame, cells, grid
    P(px0, 3, 10, 10, OL); P(px0 + 1, 4, 8, 8, (44, 76, 150))
    for k in (px0 + 3, px0 + 6): P(k, 4, 1, 8, (96, 136, 210))
    P(px0 + 1, 7, 8, 1, (96, 136, 210)); P(px0 + 1, 4, 8, 1, (130, 170, 230))
P(10, 7, 3, 2, (150, 156, 168)); P(19, 7, 3, 2, (150, 156, 168))    # struts
P(12, 4, 8, 9, OL); P(13, 5, 6, 7, (214, 166, 64)); P(13, 5, 6, 1, (246, 210, 120)); P(13, 8, 6, 1, (168, 120, 44)); P(13, 11, 6, 1, (168, 120, 44))
P(15, 1, 1, 3, OL); P(16, 1, 1, 3, OL)                  # dish mast
P(14, 0, 1, 2, OL); P(17, 0, 2, 1, OL); P(19, 1, 1, 2, OL); P(15, 0, 2, 1, (200, 204, 214)); P(17, 1, 2, 1, (200, 204, 214))  # dish opening right
P(20, 13, 1, 3, OL); P(21, 15, 3, 1, OL)                 # antenna whip pointing forward-down
Image.fromarray(sat).save("out/sky/satellite.png")
print("mid", mid.shape, "far", far.shape, "cloud", Image.open("out/sky/cloud_deck.png").size)
