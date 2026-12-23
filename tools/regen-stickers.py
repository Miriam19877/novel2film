# -*- coding: utf-8 -*-
"""重绘港风电影贴纸：生成高清 SVG 并渲染为 3x 透明 PNG（保持原文件名与宽高比）。"""
import os, subprocess, shutil
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SVG_DIR = os.path.join(ROOT, 'data', 'svg-stickers')
OUT_DIR = os.path.join(ROOT, 'public', 'stickers')
os.makedirs(SVG_DIR, exist_ok=True)
os.makedirs(OUT_DIR, exist_ok=True)

EDGE = r'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
if not os.path.isfile(EDGE):
    EDGE = r'C:/Program Files/Microsoft/Edge/Application/msedge.exe'

SERIF = "SimSun, 'Noto Serif SC', 'Songti SC', serif"
NARROW = "'Arial Narrow', 'Oswald', 'Bebas Neue', Impact, sans-serif"
SANS = "'Noto Sans SC', 'Microsoft YaHei', sans-serif"
MONO = "'Consolas', monospace"

def head(w, h):
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" '
            f'viewBox="0 0 {w} {h}">\n')

# ---------- 1. 场记板 822x729 ----------
def svg_clapboard():
    w, h = 822, 729
    s = [head(w, h)]
    s.append('''
    <defs>
      <clipPath id="topClip"><rect x="42" y="34" width="738" height="150" rx="10"/></clipPath>
      <linearGradient id="board" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#1c2d28"/><stop offset="1" stop-color="#0e1a17"/>
      </linearGradient>
    </defs>
    <!-- 主板 -->
    <rect x="42" y="150" width="738" height="548" rx="12" fill="url(#board)" stroke="#050c0a" stroke-width="10"/>
    <rect x="56" y="164" width="710" height="520" rx="6" fill="none" stroke="#b08a3e" stroke-width="3" opacity=".8"/>
    <!-- 顶盖斜纹 -->
    <g clip-path="url(#topClip)">
      <rect x="42" y="34" width="738" height="150" fill="#121b18"/>
      <g fill="#f0c24b">
    ''')
    for i in range(-2, 11):
        x = 42 + i * 92
        s.append(f'<polygon points="{x},34 {x+46},34 {x-32},184 {x-78},184"/>')
    s.append('''
      </g>
      <line x1="42" y1="182" x2="780" y2="182" stroke="#050c0a" stroke-width="8"/>
    </g>
    <rect x="42" y="34" width="738" height="150" rx="10" fill="none" stroke="#050c0a" stroke-width="10"/>
    <!-- 场记信息 -->
    <text x="88" y="252" font-family="''' + NARROW + '''" font-size="44" font-weight="700" fill="#f6ecd4" letter-spacing="3">SCENE 01</text>
    <text x="520" y="252" font-family="''' + NARROW + '''" font-size="44" font-weight="700" fill="#ffb23e" letter-spacing="3">TAKE 01</text>
    <line x1="88" y1="278" x2="734" y2="278" stroke="#b08a3e" stroke-width="3"/>
    <text x="88" y="356" font-family="''' + SERIF + '''" font-size="76" font-weight="700" fill="#f6ecd4" letter-spacing="10">大戲院</text>
    <rect x="560" y="294" width="164" height="86" rx="6" fill="none" stroke="#ff2d6f" stroke-width="6" transform="rotate(-7 642 337)"/>
    <text x="642" y="354" text-anchor="middle" font-family="''' + SERIF + '''" font-size="46" font-weight="700" fill="#ff2d6f" transform="rotate(-7 642 337)">開機</text>
    <line x1="88" y1="404" x2="734" y2="404" stroke="#b08a3e" stroke-width="2" opacity=".6"/>
    <text x="88" y="474" font-family="''' + NARROW + '''" font-size="40" fill="#2ce0c4" letter-spacing="4">NOVEL  →  FILM</text>
    <text x="88" y="542" font-family="''' + SANS + '''" font-size="30" fill="#b5a98f" letter-spacing="2">港產片 · 分鏡場記</text>
    <line x1="88" y1="586" x2="734" y2="586" stroke="#b08a3e" stroke-width="2" opacity=".6"/>
    <text x="88" y="646" font-family="''' + MONO + '''" font-size="26" fill="#b5a98f">DIRECTOR: ____   DATE: ____</text>
    </svg>''')
    return ''.join(s), w, h

# ---------- 2. 票根 645x438 ----------
def svg_ticket():
    w, h = 645, 438
    s = [head(w, h)]
    s.append('''
    <defs>
      <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#f4e3bb"/><stop offset="1" stop-color="#dcc28e"/>
      </linearGradient>
    </defs>
    <path d="M24,24 H621 V160 A42,42 0 0 0 621,244 V414 H24 V244 A42,42 0 0 0 24,160 Z"
          fill="url(#paper)" stroke="#3a2b17" stroke-width="8"/>
    <rect x="46" y="46" width="553" height="346" rx="4" fill="none" stroke="#9b6b2f" stroke-width="3" stroke-dasharray="10 7"/>
    <line x1="480" y1="46" x2="480" y2="392" stroke="#9b6b2f" stroke-width="3" stroke-dasharray="8 7"/>
    <text x="78" y="122" font-family="''' + NARROW + '''" font-size="66" font-weight="700" fill="#8c1d28" letter-spacing="5">CINEMA</text>
    <text x="78" y="176" font-family="''' + SERIF + '''" font-size="42" font-weight="700" fill="#231a10" letter-spacing="6">入場券</text>
    <text x="78" y="228" font-family="''' + NARROW + '''" font-size="30" fill="#5a4225" letter-spacing="3">ADMIT ONE</text>
    <line x1="78" y1="256" x2="448" y2="256" stroke="#9b6b2f" stroke-width="2"/>
    <text x="78" y="308" font-family="''' + SERIF + '''" font-size="34" font-weight="700" fill="#8c1d28" letter-spacing="4">九龍 · 大戲院</text>
    <text x="78" y="356" font-family="''' + MONO + '''" font-size="24" fill="#5a4225">NO. 0427   HK$ 25</text>
    <text x="550" y="150" text-anchor="middle" font-family="''' + NARROW + '''" font-size="34" font-weight="700" fill="#8c1d28" transform="rotate(90 550 150)" letter-spacing="4">ADMIT ONE</text>
    <text x="550" y="330" text-anchor="middle" font-family="''' + MONO + '''" font-size="26" fill="#5a4225" transform="rotate(90 550 330)">1994</text>
    </svg>''')
    return ''.join(s), w, h

# ---------- 3. 红电话 939x717 ----------
def svg_phone():
    w, h = 939, 717
    s = [head(w, h)]
    s.append('''
    <defs>
      <linearGradient id="red" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#e34238"/><stop offset=".5" stop-color="#b82622"/><stop offset="1" stop-color="#7d1716"/>
      </linearGradient>
      <radialGradient id="dial" cx="50%" cy="45%" r="55%">
        <stop offset="0" stop-color="#f2e6cc"/><stop offset="1" stop-color="#c8b48e"/>
      </radialGradient>
    </defs>
    <ellipse cx="470" cy="660" rx="330" ry="34" fill="#000" opacity=".28"/>
    <!-- 底座 -->
    <path d="M230,520 C230,420 310,370 470,370 C630,370 710,420 710,520 L740,628 C740,652 715,668 680,668 H260 C225,668 200,652 200,628 Z"
          fill="url(#red)" stroke="#3d0a0a" stroke-width="12"/>
    <path d="M245,520 C245,440 320,395 470,395 C620,395 695,440 695,520" fill="none" stroke="#ff8b7d" stroke-width="5" opacity=".45"/>
    <!-- 拨号盘 -->
    <circle cx="470" cy="535" r="112" fill="url(#dial)" stroke="#3d0a0a" stroke-width="10"/>
    <circle cx="470" cy="535" r="46" fill="#b82622" stroke="#3d0a0a" stroke-width="7"/>
    ''')
    import math
    for i in range(10):
        a = math.radians(-90 + i * 36)
        x, y = 470 + 82 * math.cos(a), 535 + 82 * math.sin(a)
        s.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="15" fill="#3d0a0a"/>')
    s.append('''
    <!-- 听筒 -->
    <path d="M130,268 C130,192 220,150 470,150 C720,150 810,192 810,268 C810,308 778,326 742,312 L690,290 C672,282 664,262 678,248 C706,220 620,204 470,204 C320,204 234,220 262,248 C276,262 268,282 250,290 L198,312 C162,326 130,308 130,268 Z"
          fill="url(#red)" stroke="#3d0a0a" stroke-width="12"/>
    <ellipse cx="205" cy="286" rx="58" ry="36" fill="#8c1816" stroke="#3d0a0a" stroke-width="8" transform="rotate(-14 205 286)"/>
    <ellipse cx="735" cy="286" rx="58" ry="36" fill="#8c1816" stroke="#3d0a0a" stroke-width="8" transform="rotate(14 735 286)"/>
    <path d="M300,182 C360,165 580,165 640,182" fill="none" stroke="#ff8b7d" stroke-width="6" opacity=".45"/>
    <!-- 卷线 -->
    <path d="M188,330 C140,380 170,420 140,470 C110,520 165,555 215,585" fill="none" stroke="#5c1110" stroke-width="14" stroke-linecap="round"/>
    </svg>''')
    return ''.join(s), w, h

# ---------- 4. 胶片条 600x1118 ----------
def svg_filmstrip():
    w, h = 600, 1118
    s = [head(w, h)]
    s.append('''
    <rect x="18" y="18" width="564" height="1082" rx="10" fill="#101715" stroke="#050908" stroke-width="10"/>
    <rect x="18" y="18" width="564" height="1082" rx="10" fill="none" stroke="#b08a3e" stroke-width="3" opacity=".6"/>
    ''')
    # 齿孔
    for y in range(44, 1080, 74):
        s.append(f'<rect x="38" y="{y}" width="42" height="46" rx="7" fill="#e6d9b8" opacity=".92"/>')
        s.append(f'<rect x="520" y="{y}" width="42" height="46" rx="7" fill="#e6d9b8" opacity=".92"/>')
    # 四格画面：维港夜色剪影
    frames = [(110, 210, '#23334a'), (332, 432, '#3a2b4a'), (554, 654, '#1c2f2a'), (776, 876, '#4a2b32')]
    for idx, (y0, y1, col) in enumerate(frames):
        s.append(f'<rect x="104" y="{y0}" width="392" height="{y1-y0}" rx="4" fill="{col}" stroke="#b08a3e" stroke-width="3"/>')
        s.append(f'<rect x="104" y="{y0}" width="392" height="{(y1-y0)//2}" fill="#ff2d6f" opacity="{0.12 + idx*0.03:.2f}"/>')
        # 楼群剪影
        bars = [(130,70),(175,110),(225,58),(278,136),(334,88),(390,120),(445,64)]
        for bx, bh in bars:
            s.append(f'<rect x="{bx}" y="{y1-bh}" width="28" height="{bh}" fill="#0a1210" opacity=".9"/>')
            for wy in range(y1-bh+12, y1-8, 22):
                s.append(f'<rect x="{bx+8}" y="{wy}" width="6" height="7" fill="#ffb23e" opacity=".85"/>')
        s.append(f'<text x="120" y="{y1-14}" font-family="{MONO}" font-size="20" fill="#f6ecd4">FRAME {idx+1:02d}</text>')
    s.append('</svg>')
    return ''.join(s), w, h

# ---------- 5. 黑胶唱片 924x894 ----------
def svg_vinyl():
    w, h = 924, 894
    import math
    s = [head(w, h)]
    s.append('<defs><radialGradient id="v" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#141c1a"/><stop offset=".6" stop-color="#0a0f0e"/><stop offset="1" stop-color="#1b2522"/></radialGradient></defs>')
    cx, cy = 462, 447
    s.append(f'<circle cx="{cx}" cy="{cy}" r="430" fill="url(#v)" stroke="#050908" stroke-width="14"/>')
    for r in range(130, 420, 22):
        s.append(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="none" stroke="#2ce0c4" stroke-width="1.5" opacity=".14"/>')
    s.append(f'<circle cx="{cx}" cy="{cy}" r="150" fill="#b82622" stroke="#f0c24b" stroke-width="8"/>')
    s.append(f'<circle cx="{cx}" cy="{cy}" r="128" fill="none" stroke="#f6ecd4" stroke-width="2" opacity=".7"/>')
    s.append(f'<text x="{cx}" y="{cy-38}" text-anchor="middle" font-family="{NARROW}" font-size="42" font-weight="700" fill="#f6ecd4" letter-spacing="4">33⅓ RPM</text>')
    s.append(f'<text x="{cx}" y="{cy+22}" text-anchor="middle" font-family="{SERIF}" font-size="48" font-weight="700" fill="#f6ecd4" letter-spacing="6">大戲院</text>')
    s.append(f'<text x="{cx}" y="{cy+76}" text-anchor="middle" font-family="{MONO}" font-size="24" fill="#f0c24b">SIDE A · 1994</text>')
    s.append(f'<circle cx="{cx}" cy="{cy}" r="14" fill="#0a0f0e"/>')
    s.append('</svg>')
    return ''.join(s), w, h

# ---------- 6. CINEMA 灯牌 759x462 ----------
def svg_cinema_sign():
    w, h = 759, 462
    s = [head(w, h)]
    s.append('''
    <rect x="24" y="24" width="711" height="414" rx="24" fill="#101a17" stroke="#b08a3e" stroke-width="10"/>
    <rect x="48" y="48" width="663" height="366" rx="14" fill="none" stroke="#ff2d6f" stroke-width="6" opacity=".85"/>
    <text x="380" y="220" text-anchor="middle" font-family="''' + NARROW + '''" font-size="118" font-weight="700" fill="#ff2d6f" letter-spacing="10" stroke="#ff9ec0" stroke-width="2">CINEMA</text>
    <text x="380" y="320" text-anchor="middle" font-family="''' + SERIF + '''" font-size="62" font-weight="700" fill="#ffb23e" letter-spacing="14">大戲院</text>
    </svg>''')
    return ''.join(s), w, h

# ---------- 7. 胶片卷 1074x807 ----------
def svg_filmreel():
    w, h = 1074, 807
    import math
    s = [head(w, h)]
    cx, cy = 537, 403
    s.append(f'<circle cx="{cx}" cy="{cy}" r="372" fill="#2b3530" stroke="#0a100e" stroke-width="16"/>')
    s.append(f'<circle cx="{cx}" cy="{cy}" r="340" fill="none" stroke="#b08a3e" stroke-width="10"/>')
    s.append(f'<circle cx="{cx}" cy="{cy}" r="300" fill="#18211d" stroke="#0a100e" stroke-width="8"/>')
    for i in range(3):
        a = math.radians(-90 + i * 120)
        x, y = cx + 178 * math.cos(a), cy + 178 * math.sin(a)
        s.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="86" fill="#0a100e" stroke="#b08a3e" stroke-width="6"/>')
    s.append(f'<circle cx="{cx}" cy="{cy}" r="72" fill="#b08a3e" stroke="#0a100e" stroke-width="10"/>')
    s.append(f'<circle cx="{cx}" cy="{cy}" r="26" fill="#0a100e"/>')
    s.append(f'<text x="{cx}" y="{cy+310}" text-anchor="middle" font-family="{NARROW}" font-size="34" fill="#f6ecd4" letter-spacing="6">35MM</text>')
    s.append('</svg>')
    return ''.join(s), w, h

STICKERS = {
    'clapboard': svg_clapboard, 'ticket': svg_ticket, 'phone': svg_phone,
    'filmstrip': svg_filmstrip, 'vinyl': svg_vinyl,
    'cinema-sign': svg_cinema_sign, 'filmreel': svg_filmreel,
}

for name, fn in STICKERS.items():
    svg, w, h = fn()
    sp = os.path.join(SVG_DIR, name + '.svg')
    with open(sp, 'w', encoding='utf-8') as f:
        f.write(svg)
    png = os.path.join(OUT_DIR, name + '.png')
    url = 'file:///' + sp.replace('\\', '/')
    cmd = [EDGE, '--headless=new', '--disable-gpu', '--hide-scrollbars',
           '--default-background-color=00000000',
           f'--window-size={w},{h}', f'--screenshot={png}', url]
    subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
    # 无损压缩体积
    im = Image.open(png).convert('RGBA')
    im.save(png, 'PNG', optimize=True)
    print(f'{name}: {im.size} {os.path.getsize(png)//1024}KB')
