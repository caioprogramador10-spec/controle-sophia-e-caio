"""Gera a logo e os ícones do app a partir de assets/images/logo-original.png.
Uso: python scripts/generate-icons.py  (requer Pillow e numpy)"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter
from trace_logo import trace

root = Path(__file__).resolve().parent.parent / 'assets'

# Monograma em ouro com fundo transparente. A forma vem das curvas de trace_logo.py; o brilho, do metal original.
big, mask, thin = trace(root)
a = np.asarray(big).astype(float); lum = np.clip((a.mean(2) - 22) / 205, 0, 1)[..., None] ** .82
stops, tones = [0, .32, .62, .86, 1], np.array([[92, 58, 18], [158, 110, 44], [216, 168, 88], [248, 219, 154], [255, 243, 214]])
gold = np.stack([np.interp(lum[..., 0], stops, tones[:, c]) for c in range(3)], -1)
t = np.asarray(thin)[..., None] / 255.; gold = gold * (1 - t) + np.array([214, 168, 90]) * t
full = Image.fromarray(gold.clip(0, 255).astype('uint8')).convert('RGBA'); full.putalpha(mask)
full = full.crop(mask.point(lambda v: 255 if v > 40 else 0).getbbox())
mono = full.copy(); mono.thumbnail((720, 720), Image.LANCZOS); mono.save(root / 'images/monograma.webp', quality=92)

def shrink(height, grow=0):
    """Reduz engrossando os traços finos, para o desenho não sumir em tamanhos pequenos."""
    m = full
    if grow:
        pad = Image.new('RGBA', (m.width + 40, m.height + 40), (214, 168, 90, 0)); pad.paste(m, (20, 20)); al = pad.getchannel('A')
        solid = Image.new('RGB', pad.size, (222, 178, 100)); solid.paste(pad.convert('RGB'), (0, 0), al)
        m = solid.convert('RGBA'); m.putalpha(al.filter(ImageFilter.MaxFilter(grow)))
    return m.resize((round(m.width * height / m.height), height), Image.LANCZOS)

shrink(264, 5).save(root / 'images/monograma-p.webp', quality=92)  # para usar abaixo de 100px

def icon(size, scale, path, grow=0):
    y, x = np.mgrid[0:size, 0:size] / size  # preto quente com uma luz discreta no alto
    glow = np.clip(1 - np.hypot(x - .62, y - .22) / .95, 0, 1)[..., None] ** 1.6
    img = Image.fromarray((np.array([20, 17, 10]) + glow * np.array([46, 32, 12])).astype('uint8')).convert('RGBA')
    m = shrink(round(size * scale), grow); img.alpha_composite(m, ((size - m.width) // 2, (size - m.height) // 2))
    img = img.convert('RGB'); img.save(root / path, optimize=True); return img

big_icon = icon(512, .8, 'icons/icon-512.png', 3)
icon(192, .82, 'icons/icon-192.png', 7); icon(180, .82, 'icons/apple-touch-icon.png', 7); icon(48, .94, 'icons/favicon.png', 17)
icon(512, .62, 'icons/icon-maskable-512.png', 5)
# Selo da barra de status do Android: silhueta branca do monograma.
s = shrink(92, 13); badge = Image.new('RGBA', (96, 96), (255, 255, 255, 0)); alpha = Image.new('L', (96, 96), 0)
alpha.paste(s.getchannel('A'), ((96 - s.width) // 2, 2)); badge.putalpha(alpha); badge.save(root / 'icons/badge-96.png')
if len(sys.argv) > 1:
    sheet = Image.new('RGB', (1500, 740), (20, 17, 10)); sheet.paste(mono, (10, 10), mono); sheet.paste(big_icon, (540, 10)); x = 1070
    for n, y in (('icon-192', 10), ('apple-touch-icon', 220), ('favicon', 420)): sheet.paste(Image.open(root / f'icons/{n}.png').convert('RGB'), (x, y))
    sheet.paste(Image.open(root / 'icons/icon-maskable-512.png').resize((192, 192)), (1280, 10)); sheet.paste(badge, (1160, 420), badge)
    for h, x in ((112, 540), (56, 640), (44, 700)): q = shrink(h * 2, 5).resize((round(full.width * h / full.height), h), Image.LANCZOS); sheet.paste(q, (x, 560), q)
    sheet.save(sys.argv[1])
