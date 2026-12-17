# The ant city's art: four orthographic pixel-art views per object (TOP, SIDE, FRONT, BACK), drawn here at native
# resolution, for sprite-stacking.dev's slicer (views_to_slices.py) to carve into slice strips.
import sys, numpy as np
from PIL import Image

def hexc(h): return np.array([int(h[i:i+2], 16) for i in (1, 3, 5)] + [255], dtype=np.uint8)
def canvas(w, h): return np.zeros((h, w, 4), dtype=np.uint8)
def ell(a, cx, cy, rx, ry, col, cond=None):
    h, w = a.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    m = ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2 <= 1.0
    if cond is not None: m &= cond(xx, yy)
    a[m] = hexc(col)
    return m
def rect(a, x0, y0, x1, y1, col): a[y0:y1+1, x0:x1+1] = hexc(col)
def dome(a, cx, base, rx, ry, cols):
    # a half-ellipse standing on row `base`, in bands of colour from the top down
    h, w = a.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]
    m = (((xx - cx) / rx) ** 2 + ((yy - base) / ry) ** 2 <= 1.0) & (yy <= base)
    for i, c in enumerate(cols):
        band = m & (yy >= base - ry + (i * (ry + 1)) / len(cols)) & (yy < base - ry + ((i + 1) * (ry + 1)) / len(cols))
        a[band] = hexc(c)
    return m

def sheet(views, path, gap=6, scale=8):
    H = max(v.shape[0] for v in views)
    W = sum(v.shape[1] for v in views) + gap * (len(views) + 1)
    out = np.zeros((H + 2 * gap, W, 4), dtype=np.uint8); out[...] = 255
    x = gap
    for v in views:
        h, w = v.shape[:2]
        region = out[gap:gap+h, x:x+w]
        m = v[..., 3] > 0
        region[m] = v[m]
        x += w + gap
    Image.fromarray(out).resize((out.shape[1] * scale, out.shape[0] * scale), Image.NEAREST).save(path)

# ---- the worker ant's body (the legs are drawn by the player, so they can walk) ----
def ant(L=14, W=7, H=6, body='#8f3f20', dark='#5e2410', hi='#c0683a', head='#6a2a14'):
    top = canvas(W, L)  # front (head) points down
    ell(top, 3, 2.6, 3.3, 2.9, dark); ell(top, 2.6, 2.0, 1.4, 1.2, hi)      # abdomen, its shine
    rect(top, 3, 6, 3, 6, dark)                                              # waist
    ell(top, 3, 8, 1.8, 1.6, body); top[7, 2] = hexc(hi)                     # thorax
    rect(top, 3, 10, 3, 10, dark)                                            # neck
    ell(top, 3, 11.8, 2.2, 1.6, head); top[12, 1] = hexc('#1a0c06'); top[12, 5] = hexc('#1a0c06')  # head, eyes
    side = canvas(L, H)  # front points left
    ell(side, 1.8, 3.2, 1.9, 1.7, head); side[2, 1] = hexc('#1a0c06')
    rect(side, 3, 3, 3, 4, dark)
    ell(side, 5.2, 3.3, 1.8, 1.4, body); side[2, 5] = hexc(hi)
    rect(side, 7, 3, 7, 4, dark)
    ell(side, 10.4, 2.7, 3.3, 2.6, dark); side[1, 9] = hexc(hi); side[1, 10] = hexc(hi)
    front = canvas(W, H); ell(front, 3, 2.7, 3.3, 2.6, dark); ell(front, 3, 3.3, 2.2, 1.6, head); front[3, 2] = front[3, 4] = hexc('#1a0c06')
    back = canvas(W, H); ell(back, 3, 2.7, 3.3, 2.6, dark); back[1, 2] = back[1, 3] = hexc(hi)
    return [top, side, front, back]

def queen():
    v = ant(L=20, W=11, H=8)  # scaled up below
    return v

def queen_views():
    L, W, H = 22, 11, 8
    top = canvas(W, L)
    ell(top, 5, 4.5, 5.2, 4.6, '#7a3a16'); ell(top, 4.2, 3.2, 2.0, 1.6, '#c98a3a')
    for r in range(1, 8, 2): rect(top, 1, r, 9, r, '#5e2a10') if r > 1 else None
    ell(top, 5, 11.5, 2.8, 2.4, '#a4561f'); top[10, 4] = hexc('#e0a050')
    rect(top, 4, 13, 6, 15, '#5e2a10')
    ell(top, 5, 17.5, 3.0, 2.4, '#7a3216'); top[18, 3] = top[18, 7] = hexc('#140a04')
    # wings folded over the abdomen, pale
    for (cx, cy) in ((3.2, 7.5), (6.8, 7.5)):
        ell(top, cx, cy, 1.8, 4.2, '#e9e2d2', lambda x, y: y >= 5)
    side = canvas(L, H)
    ell(side, 2.6, 4.5, 2.6, 2.3, '#7a3216'); side[3, 1] = hexc('#140a04')
    rect(side, 4, 4, 6, 5, '#5e2a10'); rect(side, 9, 4, 10, 5, '#5e2a10')
    ell(side, 7.6, 4.5, 2.6, 2.0, '#a4561f'); side[3, 7] = hexc('#e0a050')
    ell(side, 15.2, 3.9, 5.8, 3.6, '#7a3a16'); side[1, 14] = side[1, 15] = hexc('#c98a3a')
    rect(side, 9, 1, 15, 1, '#e9e2d2')
    front = canvas(W, H); ell(front, 5, 3.9, 5.2, 3.6, '#7a3a16'); ell(front, 5, 4.6, 2.9, 2.3, '#7a3216'); front[4, 4] = front[4, 6] = hexc('#140a04')
    back = canvas(W, H); ell(back, 5, 3.9, 5.2, 3.6, '#7a3a16'); back[1, 4] = back[1, 5] = hexc('#c98a3a')
    return [top, side, front, back]

def mound(D=40, H=16):
    top = canvas(D, D)
    c = (D - 1) / 2
    for r, col in ((20, '#4a3826'), (16, '#5b4530'), (12, '#6b5238'), (8, '#7a5e40'), (4.5, '#2a1d12'), (2.6, '#0e0906')):
        ell(top, c, c, r, r, col)
    rng = np.random.default_rng(3)
    for _ in range(70):
        x, y = rng.integers(0, D, 2)
        if ((x - c) ** 2 + (y - c) ** 2) ** 0.5 < 18 and ((x - c) ** 2 + (y - c) ** 2) ** 0.5 > 6: top[y, x] = hexc(['#8a6c4a', '#3d2e1f', '#9a7a52'][rng.integers(0, 3)])
    def prof(door):
        a = canvas(D, H)
        dome(a, c, H - 1, 20, H - 1, ['#7a5e40', '#6b5238', '#5b4530', '#4a3826'])
        if door:
            ell(a, c, H - 1, 3.2, 4.5, '#140d08')
        return a
    return [top, prof(True), prof(True), prof(False)]

def chamber(D=24, H=13, cols=('#f6ecd2', '#efe2c2', '#d9c9a2', '#b9a77e'), door='#3a2a18'):
    top = canvas(D, D); c = (D - 1) / 2
    for r, col in zip((11.9, 9, 6, 3), reversed(cols)): ell(top, c, c, r, r, col)
    top[int(c) - 4, int(c) - 4] = hexc('#ffffff')
    def prof(d):
        a = canvas(D, H)
        dome(a, c, H - 1, 11.9, H - 1, list(cols))
        if d: ell(a, c, H - 1, 2.6, 4.2, door)
        return a
    return [top, prof(True), prof(True), prof(False)]

def granary(D=20, H=22):
    top = canvas(D, D); c = (D - 1) / 2
    for r, col in ((9.9, '#b7832c'), (7, '#e6b84c'), (4, '#f4d27a'), (1.6, '#fff0c0')): ell(top, c, c, r, r, col)
    def prof(d):
        a = canvas(D, H)
        rect(a, 1, 9, D - 2, H - 1, '#d9a23e')
        for r in (11, 15, 19): rect(a, 1, r, D - 2, r, '#a8741f')
        dome(a, c, 9, 8.9, 9, ['#fff0c0', '#f4d27a', '#e6b84c', '#d9a23e'])
        if d: rect(a, int(c) - 1, H - 6, int(c) + 1, H - 1, '#4a3010')
        return a
    return [top, prof(True), prof(True), prof(False)]

def gallery(D=14, H=32):
    top = canvas(D, D); c = (D - 1) / 2
    ell(top, c, c, 6.9, 6.9, '#8a5e3a'); ell(top, c, c, 4.5, 4.5, '#6a4428'); ell(top, c, c, 2, 2, '#2a1a10')
    for (x, y) in ((c, 0.5), (c, D - 1.5), (0.5, c), (D - 1.5, c)): top[int(y), int(x)] = hexc('#c08a5a')
    def prof(d):
        a = canvas(D, H)
        for y in range(H):
            half = 3.6 + 3.3 * (y / (H - 1))  # narrower as it rises
            x0, x1 = int(round(c - half)), int(round(c + half))
            col = '#b9875a' if (y // 4) % 2 == 0 else '#a5764c'
            rect(a, x0, y, x1, y, col)
        rect(a, int(c) - 3, 0, int(c) + 3, 1, '#d6a272')
        for y in (7, 15, 23):
            rect(a, int(c), y, int(c), y + 1, '#2a1a10')
        if d: rect(a, int(c) - 1, H - 4, int(c) + 1, H - 1, '#2a1a10')
        return a
    return [top, prof(True), prof(True), prof(False)]

def pile(D=20, H=8):
    # grey values, tinted to each patch's colour in the page
    top = canvas(D, D); c = (D - 1) / 2
    rng = np.random.default_rng(5)
    ell(top, c, c, 9.9, 9.9, '#9a9a9a')
    for _ in range(46):
        x, y = rng.normal(c, 4.2, 2)
        r = rng.uniform(1.2, 2.2)
        g = rng.integers(150, 256)
        if ((x - c) ** 2 + (y - c) ** 2) ** 0.5 < 8.5: ell(top, x, y, r, r, '#%02x%02x%02x' % (g, g, g))
    def prof():
        a = canvas(D, H)
        dome(a, c, H - 1, 9.9, H - 1, ['#f0f0f0', '#d0d0d0', '#b0b0b0', '#8a8a8a'])
        for _ in range(10):
            x = rng.integers(2, D - 2); y = rng.integers(2, H - 1)
            if a[y, x, 3]: a[y, x] = hexc('#ffffff')
        return a
    return [top, prof(), prof(), prof()]

OBJECTS = {'ant': ant(), 'queen': queen_views(), 'mound': mound(), 'nursery': chamber(), 'granary': granary(), 'gallery': gallery(), 'pile': pile()}
if __name__ == '__main__':
    out = sys.argv[1]
    for name, views in OBJECTS.items():
        sheet(views, f'{out}/{name}.views.png')
        print(name, views[1].shape[0])
