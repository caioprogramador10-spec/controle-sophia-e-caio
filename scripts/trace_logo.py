"""Contorno do monograma traçado em curvas e encaixado na borda do metal de assets/images/logo-original.png.
Devolve (imagem RGB ampliada 4x, máscara, máscara só dos traços finos). Usado por generate-icons.py."""
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

BOX, K, SS = (52, 8, 336, 410), 4, 2
SHAPES = {
 'S': [(672,82),(668,115),(640,133),(590,118),(530,106),(460,100),(390,102),(330,118),(270,150),(220,196),(185,250),(172,310),(180,365),(205,420),(250,470),(310,510),(380,540),(450,570),(520,605),(580,650),(620,700),(637,760),(632,820),(610,868),(565,905),(520,932),(560,925),(605,898),(650,850),(685,800),(705,740),(708,680),(690,625),(650,575),(590,530),(520,490),(450,455),(380,425),(320,385),(280,330),(262,270),(268,215),(300,165),(350,135),(420,118),(490,118),(560,135),(610,165),(645,205),(668,255),(678,300),(682,220),(678,140)],
 'laco': [(155,992),(141,920),(133,830),(140,760),(165,695),(205,642),(260,608),(235,630),(200,670),(184,730),(186,800),(210,860),(255,905),(310,935),(370,950),(368,960),(290,945),(230,922),(190,920),(168,945)],
 'C': [(968,805),(962,850),(940,868),(900,858),(850,835),(780,815),(700,812),(620,820),(550,845),(480,885),(410,935),(350,1000),(305,1075),(280,1160),(275,1240),(290,1330),(330,1420),(400,1490),(490,1535),(590,1553),(690,1550),(800,1532),(862,1498),(920,1442),(968,1378),(1003,1305),(993,1301),(940,1378),(880,1436),(800,1488),(710,1512),(640,1505),(570,1478),(505,1430),(455,1365),(422,1290),(396,1210),(388,1140),(400,1050),(430,970),(480,900),(550,855),(630,830),(720,830),(800,850),(870,895),(920,955),(950,1020),(968,1065),(975,1000),(975,900)],
 'f1': [(492,330),(540,335),(590,350),(630,380),(660,412),(640,420),(590,412),(545,385),(510,350)],
 'f2': [(668,322),(682,360),(700,400),(708,418),(690,405),(668,380),(658,350)],
 'f3': [(612,448),(650,460),(690,480),(720,515),(752,558),(715,545),(670,525),(640,495),(620,465)],
 'f4': [(780,372),(800,400),(822,440),(826,485),(815,520),(805,548),(785,520),(768,480),(763,430),(772,395)],
 'f5': [(985,262),(935,295),(885,350),(860,400),(848,450),(846,505),(880,485),(930,445),(960,390),(972,330)],
 'f6': [(995,572),(930,578),(870,590),(830,625),(805,667),(850,668),(910,655),(950,625)],
 'f7': [(965,745),(900,738),(850,742),(803,763),(850,780),(890,782),(925,768)],
 'f8': [(722,568),(712,605),(722,635),(745,655),(772,668),(760,630),(740,590)],
 'f9': [(645,570),(680,600),(700,640),(712,672),(680,655),(650,625),(638,600)],
 'f10': [(735,862),(775,862),(800,878),(824,897),(785,892),(755,880)],
 'f11': [(803,757),(825,725),(868,710),(845,738)],
}
SHARP = {'S': [0,2,45,47], 'laco': [0,6], 'C': [0,2,25,26,50], 'f1': [0,4], 'f2': [0,3], 'f3': [0,4], 'f4': [0,5], 'f5': [0,5], 'f6': [0,4], 'f7': [0,3], 'f8': [0,4], 'f9': [0,3], 'f10': [0,3], 'f11': [0,2]}
STROKES = [
 (8, [(205,642),(250,612),(310,598),(370,602),(430,625),(480,665),(515,720),(530,780),(537,850),(531,950),(528,1040),(540,1130),(562,1192),(600,1245),(645,1280),(700,1300),(760,1306),(830,1290),(890,1250),(935,1200),(965,1148)]),
 (10, [(605,893),(530,935),(450,960),(370,955)]),
 (7, [(600,905),(640,880),(690,835),(720,800),(745,755),(772,700),(790,640),(805,575),(848,505)]),
 (6, [(775,690),(772,640),(762,575),(735,500),(700,445),(660,412)]), (5, [(735,500),(740,478),(742,458)]), (5, [(700,445),(692,425),(684,400)]),
 (6, [(715,803),(760,780),(803,763)]), (6, [(772,695),(788,680),(805,667)]), (6, [(712,672),(735,710),(742,752)]), (6, [(650,868),(690,852),(735,862)]),
]

def spline(p, closed, sharp=()):
    p, out, n = [np.array(q, float) for q in p], [], len(p)
    for i in range(n if closed else n - 1):
        a, b = p[i], p[(i + 1) % n]
        before = p[i - 1] if (closed or i) and i not in sharp else a
        after = p[(i + 2) % n] if (closed or i + 2 < n) and (i + 1) % n not in sharp else b
        m0, m1 = (b - before) / (2 if before is not a else 1), (after - a) / (2 if after is not b else 1)
        steps = max(3, int(np.hypot(*(b - a)) / 3)); t = np.arange(steps)[:, None] / steps
        out.append((2*t**3 - 3*t**2 + 1) * a + (t**3 - 2*t**2 + t) * m0 + (3*t**2 - 2*t**3) * b + (t**3 - t**2) * m1)
    return np.concatenate(out)

def trace(root):
    src = Image.open(Path(root) / 'images/logo-original.png').convert('RGB').crop(BOX)
    big = src.resize((src.width * K, src.height * K), Image.LANCZOS)
    a = np.asarray(big.filter(ImageFilter.GaussianBlur(2))).astype(float)
    edge = (a.max(2) - a.min(2)) / a.max(2).clip(1) + (110 - a.mean(2)).clip(0) / 200
    H, W = edge.shape
    def snap(q, closed, reach, sigma=7):
        d = (np.roll(q, -1, 0) - np.roll(q, 1, 0)) if closed else np.gradient(q, axis=0)
        nrm = np.stack([d[:, 1], -d[:, 0]], 1) / np.hypot(d[:, 0], d[:, 1]).clip(1e-6)[:, None]
        r = np.arange(-reach, reach + 1)
        pts = q[:, None] + nrm[:, None] * r[None, :, None]
        v = edge[pts[..., 1].round().astype(int).clip(0, H - 1), pts[..., 0].round().astype(int).clip(0, W - 1)] - np.abs(r) * .012
        off = r[v.argmax(1)].astype(float)
        k = np.exp(-np.arange(-20, 21)**2 / (2 * sigma**2)); k /= k.sum()
        off = np.convolve(np.pad(off, 20, 'wrap' if closed else 'edge'), k, 'valid')
        return q + nrm * off[:, None]
    mask = Image.new('L', (W * SS, H * SS), 0); d = ImageDraw.Draw(mask)
    for name, p in SHAPES.items():
        q = snap(spline(p, True, SHARP.get(name, ())), True, 12 if name in 'S C laco' else 6, 7 if name in 'S C laco' else 4)
        poly = [tuple(x) for x in q * SS]
        d.polygon(poly, fill=255); d.line(poly + poly[:1], fill=255, width=3 * SS, joint='curve')
    thin = Image.new('L', mask.size, 0); dt = ImageDraw.Draw(thin)
    for w, p in STROKES:
        q = snap(spline(p, False), False, 8)
        d.line([tuple(x) for x in q * SS], fill=255, width=w * SS, joint='curve'); dt.line([tuple(x) for x in q * SS], fill=255, width=(w + 1) * SS, joint='curve')
        for x, y in (q[0], q[-1]): d.ellipse([(x - w/2) * SS, (y - w/2) * SS, (x + w/2) * SS, (y + w/2) * SS], fill=255)
    for x, y, r in ((742, 449, 10), (782, 736, 6)): d.ellipse([(x - r) * SS, (y - r) * SS, (x + r) * SS, (y + r) * SS], fill=255)
    for body in ('S', 'C', 'laco'): dt.polygon([tuple(x) for x in snap(spline(SHAPES[body], True, SHARP[body]), True, 12) * SS], fill=0)
    return big, mask.resize((W, H), Image.LANCZOS), thin.resize((W, H), Image.LANCZOS)
