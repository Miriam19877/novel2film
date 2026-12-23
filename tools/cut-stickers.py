#!/usr/bin/env python3
"""Cut out the 5 user-supplied sticker sources into clean transparent PNGs.

Method: edge-connected near-white flood fill (removes paper background AND
faint watermark tint connected to it), then edge decontamination so no white
halo remains. Sticker interiors (white lettering, cream ticket stock, silver
film reel) stay intact because they are enclosed by dark outlines.
"""
import os
from collections import deque
from PIL import Image, ImageFilter

SRC = "C:/Users/lenovo/Desktop"
DST = "D:/vibe coding作业/novel2film/public/stickers"

JOBS = [
    ("action.jpg",      "clapboard.png"),   # 左下角：场记板
    ("电影票.jpg",      "ticket.png"),      # 右下角：电影票
    ("胶卷.jpg",        "filmreel.png"),    # 右上角：胶片卷
    ("胶片电影.jpg",    "filmstrip.png"),   # 电影票上方：竖排港片胶片
    ("留声机.jpg",      "gramophone.png"),  # 留声机
]


def cut(src, dst):
    im = Image.open(os.path.join(SRC, src)).convert("RGB")
    w, h = im.size
    px = im.load()
    n = w * h

    # 1) candidate near-white / faint-grey background mask
    white = bytearray(n)
    for y in range(h):
        row = y * w
        for x in range(w):
            r, g, b = px[x, y]
            lo = min(r, g, b)
            hi = max(r, g, b)
            if lo > 205 and (hi - lo) < 28:
                white[row + x] = 1

    # 2) flood fill from all four edges over the candidate white mask
    bg = bytearray(n)
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            i = y * w + x
            if white[i] and not bg[i]:
                bg[i] = 1
                q.append(i)
    for y in range(h):
        for x in (0, w - 1):
            i = y * w + x
            if white[i] and not bg[i]:
                bg[i] = 1
                q.append(i)
    while q:
        i = q.popleft()
        x = i % w
        y = i // w
        if x > 0:
            j = i - 1
            if white[j] and not bg[j]:
                bg[j] = 1; q.append(j)
        if x + 1 < w:
            j = i + 1
            if white[j] and not bg[j]:
                bg[j] = 1; q.append(j)
        if y > 0:
            j = i - w
            if white[j] and not bg[j]:
                bg[j] = 1; q.append(j)
        if y + 1 < h:
            j = i + w
            if white[j] and not bg[j]:
                bg[j] = 1; q.append(j)

    # 3) soft alpha on the transition band + remove isolated pale watermark specks
    rgba = im.convert("RGBA")
    op = rgba.load()
    for y in range(h):
        row = y * w
        for x in range(w):
            i = row + x
            if bg[i]:
                op[x, y] = (0, 0, 0, 0)
            else:
                r, g, b, _ = op[x, y]
                lo, hi = min(r, g, b), max(r, g, b)
                # faint neutral watermark left inside the cutout region
                if lo > 226 and (hi - lo) < 14:
                    # only if adjacent to background (not enclosed lettering)
                    near_bg = False
                    for dx, dy in ((-1,0),(1,0),(0,-1),(0,1),(-1,-1),(1,-1),(-1,1),(1,1)):
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < w and 0 <= ny < h and bg[ny * w + nx]:
                            near_bg = True; break
                    if near_bg:
                        op[x, y] = (r, g, b, 40)
                # semi-transparent anti-alias edge -> derive alpha from whiteness
                elif lo > 202 and (hi - lo) < 22:
                    near_bg = False
                    for dx, dy in ((-1,0),(1,0),(0,-1),(0,1)):
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < w and 0 <= ny < h and bg[ny * w + nx]:
                            near_bg = True; break
                    if near_bg:
                        a = max(40, min(220, int((235 - lo) * 7)))
                        op[x, y] = (r, g, b, a)

    # 4) remove residual white anti-alias rim:
    #    erode alpha by 1px, then recolor near-edge pale pixels from inner opaque neighbor
    alpha = rgba.getchannel("A")
    alpha = alpha.filter(ImageFilter.MinFilter(3))
    rgba.putalpha(alpha)
    op = rgba.load()
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            if op[x, y][3] < 160:
                continue
            r, g, b, a = op[x, y]
            if min(r, g, b) > 168 and (max(r, g, b) - min(r, g, b)) < 32:
                # look inward for a saturated/dark opaque replacement
                found = None
                for rad in (2, 3, 4):
                    for dx, dy in ((-rad,0),(rad,0),(0,-rad),(0,rad)):
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < w and 0 <= ny < h:
                            pr, pg, pb, pa = op[nx, ny]
                            if pa > 200 and not (min(pr,pg,pb) > 168 and (max(pr,pg,pb)-min(pr,pg,pb)) < 32):
                                found = (pr, pg, pb); break
                    if found: break
                if found:
                    op[x, y] = (found[0], found[1], found[2], a)

    # 5) crop to opaque bbox + small transparent padding
    bbox = rgba.getbbox()
    if bbox:
        l, t, r, b = bbox
        pad = 6
        l = max(0, l - pad); t = max(0, t - pad)
        r = min(w, r + pad); b = min(h, b + pad)
        rgba = rgba.crop((l, t, r, b))

    out = os.path.join(DST, dst)
    rgba.save(out, "PNG", optimize=True)
    print(f"{src} -> {dst}  {rgba.size}  mode={rgba.mode}")


if __name__ == "__main__":
    for a, b in JOBS:
        cut(a, b)
