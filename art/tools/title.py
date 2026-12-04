import numpy as np
from PIL import Image
G = {"H":["X...X","X...X","X...X","XXXXX","X...X","X...X","X...X"],
     "O":[".XXX.","XX.XX","X...X","X...X","X...X","XX.XX",".XXX."],
     "S":[".XXXX","X....","X....",".XXX.","....X","....X","XXXX."],
     "T":["XXXXX","..X..","..X..","..X..","..X..","..X..","..X.."],
     "I":["XXXXX","..X..","..X..","..X..","..X..","..X..","XXXXX"],
     "L":["X....","X....","X....","X....","X....","X....","XXXXX"],
     "E":["XXXXX","X....","X....","XXXX.","X....","X....","XXXXX"],
     "A":["..X..",".X.X.","X...X","XXXXX","X...X","X...X","X...X"],
     "K":["X...X","X..X.","X.X..","XX...","X.X..","X..X.","X...X"],
     "V":["X...X","X...X","X...X","X...X",".X.X.",".X.X.","..X.."],
     "R":["XXXX.","X...X","X...X","XXXX.","X.X..","X..X.","X...X"]}
SC, GAP, PAD = 7, 7, 8
def word(w):
    W = len(w) * (5 * SC + GAP) - GAP; m = np.zeros((7 * SC, W), bool)
    for i, ch in enumerate(w):
        g = np.array([[c == "X" for c in r] for r in G[ch]]).repeat(SC, 0).repeat(SC, 1)
        m[:, i * (5 * SC + GAP):i * (5 * SC + GAP) + 5 * SC] = g
    return m
l1, l2 = word("HOSTILE"), word("TAKEOVER")
W = max(l1.shape[1], l2.shape[1]) + 2 * PAD + 24; H = l1.shape[0] + l2.shape[0] + 10 + 2 * PAD + 26
txt = np.zeros((H, W), bool); line = np.zeros((H, W), int)
y1 = PAD; x1 = (W - l1.shape[1]) // 2 - 10
txt[y1:y1 + l1.shape[0], x1:x1 + l1.shape[1]] |= l1; line[y1:y1 + l1.shape[0], x1:x1 + l1.shape[1]][l1] = 1
y2 = y1 + l1.shape[0] + 10; x2 = (W - l2.shape[1]) // 2
txt[y2:y2 + l2.shape[0], x2:x2 + l2.shape[1]] |= l2; line[y2:y2 + l2.shape[0], x2:x2 + l2.shape[1]][l2] = 2
img = np.zeros((H, W, 4), np.uint8)
def put(mask, col): img[mask, :3] = col; img[mask, 3] = 255
def dil(m, r=1):
    o = m.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1): o |= np.roll(np.roll(m, dy, 0), dx, 1)
    return o
# stock arrow behind: rising zig-zag from lower-left to upper-right, thick 5 px
by = y2 + l2.shape[0] + 14
pts = [(x2, by + 6), (x2 + 60, by - 2), (x2 + 110, by + 4), (x2 + 190, by - 4), (x2 + 240, by + 2), (x2 + l2.shape[1] + 4, by - 12)]
arr = np.zeros((H, W), bool)
for (xa, ya), (xb, yb) in zip(pts[:-1], pts[1:]):
    for t in np.linspace(0, 1, 400):
        x, y = int(round(xa + (xb - xa) * t)), int(round(ya + (yb - ya) * t)); arr[y - 1:y + 2, x - 1:x + 2] = True
hx, hy = pts[-1]
for k in range(8): arr[hy - k:hy + k + 1, hx + 8 - k] = True
arr[:, :] &= True
put(dil(arr, 2), (20, 22, 36)); put(arr, (64, 200, 110)); put(arr & np.roll(~arr, 1, 0), (150, 240, 170))
# letters: shadow, outline, then fill; blue/red split at the vertical centre line
put(np.roll(np.roll(dil(txt, 2), 3, 0), 2, 1) & ~dil(txt, 2), (20, 22, 36))
put(dil(txt, 2), (20, 22, 36))
X = np.arange(W)[None, :].repeat(H, 0); left = X < W // 2
blue, blue_hi, blue_lo = (60, 120, 230), (150, 196, 255), (34, 72, 168)
red, red_hi, red_lo = (226, 72, 62), (255, 166, 150), (156, 40, 40)
top = txt & ~np.roll(txt, 1, 0); bot = txt & ~np.roll(txt, -SC, 0)
for side, (c, hi, lo) in ((left, (blue, blue_hi, blue_lo)), (~left, (red, red_hi, red_lo))):
    put(txt & side, c); put(bot & side, lo); put(top & side, hi)
# split seam: a 1-px cream "necktie" divide line through the letters
put(txt & (X == W // 2), (252, 240, 214))
ys, xs = np.where(img[..., 3] > 0); img = img[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
Image.fromarray(img).save("out/title.png"); print(img.shape[1], img.shape[0])
