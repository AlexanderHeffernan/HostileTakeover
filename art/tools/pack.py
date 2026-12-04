"""Rewrite every PNG under a folder as an indexed (palette) PNG when it has 256 colours or fewer.

Usage:
  python -I pack.py <dir>

Pixel art has few colours, so this is lossless and usually halves the file. Each file is checked
pixel for pixel against the original before it is replaced.
"""
import io
import sys
from pathlib import Path

import numpy as np
from PIL import Image

before = after = 0
for f in sorted(Path(sys.argv[1]).rglob("*.png")):
    src = f.read_bytes()
    im = Image.open(io.BytesIO(src)).convert("RGBA")
    a = np.array(im)
    a[a[..., 3] == 0] = 0  # one fully transparent colour
    flat = a.reshape(-1, 4)
    cols, idx = np.unique(flat.view(np.uint32), return_inverse=True)
    before += len(src)
    if len(cols) > 256:
        after += len(src)
        continue
    pal = cols.view(np.uint8).reshape(-1, 4)
    p = Image.fromarray(idx.reshape(a.shape[:2]).astype(np.uint8), "P")
    p.putpalette(pal[:, :3].flatten().tolist())
    if (pal[:, 3] < 255).any():
        p.info["transparency"] = bytes(pal[:, 3].tolist())
    out = io.BytesIO()
    p.save(out, "PNG", optimize=True, transparency=p.info.get("transparency"))
    check = np.array(Image.open(io.BytesIO(out.getvalue())).convert("RGBA"))
    check[check[..., 3] == 0] = 0
    if len(out.getvalue()) < len(src) and (check == a).all():
        f.write_bytes(out.getvalue())
        after += len(out.getvalue())
    else:
        after += len(src)
print(f"{before // 1024} KB -> {after // 1024} KB")
