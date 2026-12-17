# -*- coding: utf-8 -*-
"""从用户提供的港风/电影贴纸合集里裁出独立元素，去白底输出透明 PNG。
只去除与边缘连通的近白背景，保留贴纸内部白色细节。
"""
from PIL import Image
from collections import deque
import os

DESKTOP = 'C:/Users/lenovo/Desktop'
OUT = 'D:/vibe coding作业/novel2film/public/stickers'
os.makedirs(OUT, exist_ok=True)

# (源图, 输出名, 裁剪框百分比 x0,y0,x1,y1)
CROPS = [
    ('微信图片_20261217203946_439_93.jpg', 'ticket',      (0.02, 0.02, 0.20, 0.15)),  # TICKET CINEMA 票根
    ('微信图片_20261217203946_439_93.jpg', 'clapboard',   (0.51, 0.39, 0.73, 0.58)),  # 场记板 Clap
    ('微信图片_20261217203946_439_93.jpg', 'filmreel',    (0.50, 0.58, 0.78, 0.79)),  # 胶片卷
    ('微信图片_20261217203946_439_93.jpg', 'cinema-sign', (0.78, 0.58, 0.99, 0.70)),  # CINEMA 红标
    ('微信图片_20261217203949_442_93.jpg', 'vinyl',       (0.37, 0.04, 0.63, 0.30)),  # 黑胶唱片
    ('微信图片_20261217203949_442_93.jpg', 'phone',       (0.37, 0.30, 0.63, 0.51)),  # 红电话
    ('微信图片_20261217203949_442_93.jpg', 'filmstrip',   (0.66, 0.04, 0.91, 0.49)),  # 胶片条
]


def remove_edge_white(img, thresh=228, tol=20):
    img = img.convert('RGBA')
    w, h = img.size
    px = img.load()
    visited = bytearray(w * h)
    q = deque()

    def is_white(r, g, b):
        return r > thresh - tol and g > thresh - tol and b > thresh - tol

    for x in range(w):
        for y in (0, h - 1):
            r, g, b, _ = px[x, y]
            if is_white(r, g, b):
                idx = y * w + x
                visited[idx] = 1
                q.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            r, g, b, _ = px[x, y]
            if is_white(r, g, b):
                idx = y * w + x
                if not visited[idx]:
                    visited[idx] = 1
                    q.append((x, y))
    while q:
        x, y = q.popleft()
        r, g, b, _ = px[x, y]
        px[x, y] = (r, g, b, 0)
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not visited[idx]:
                    rr, gg, bb, _ = px[nx, ny]
                    if is_white(rr, gg, bb):
                        visited[idx] = 1
                        q.append((nx, ny))
    return img


def trim(img, pad=4):
    bbox = img.getbbox()
    if not bbox:
        return img
    x0, y0, x1, y1 = bbox
    return img.crop((max(0, x0 - pad), max(0, y0 - pad), min(img.width, x1 + pad), min(img.height, y1 + pad)))


for src, name, box in CROPS:
    im = Image.open(os.path.join(DESKTOP, src))
    w, h = im.size
    x0, y0, x1, y1 = box
    crop = im.crop((int(x0 * w), int(y0 * h), int(x1 * w), int(y1 * h)))
    out = trim(remove_edge_white(crop))
    path = os.path.join(OUT, name + '.png')
    out.save(path)
    print(f'{name:12s} -> {out.size[0]}x{out.size[1]}  {path}')
