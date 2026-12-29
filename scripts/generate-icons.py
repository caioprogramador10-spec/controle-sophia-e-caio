"""Gera a logo e os ícones do app a partir de assets/images/logo-original.png.
Mantém o papel creme original em volta do monograma. Uso: python scripts/generate-icons.py  (requer Pillow e numpy)"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

root = Path(__file__).resolve().parent.parent / 'assets'
src = Image.open(root / 'images/logo-original.png').convert('RGB')
PAPER = (243, 227, 209)
# Área do monograma, sem a folha do canto superior esquerdo e sem o texto do rodapé.
box = (52, 8, 336, 422)
crop = src.crop(box)
arr = np.asarray(crop).astype(float)
# Uniformiza a luz do papel: estima o fundo só pelos pontos de papel e o leva para PAPER.
yy, xx = np.mgrid[0:crop.height, 0:crop.width] / 400
is_paper = (arr.max(2) - arr.min(2) < 60) & (arr.mean(2) > 200)
basis = np.stack([np.ones_like(xx), xx, yy, xx * yy, xx**2, yy**2], -1)
for c in range(3):
    k, *_ = np.linalg.lstsq(basis[is_paper], arr[..., c][is_paper], rcond=None)
    arr[..., c] *= PAPER[c] / (basis @ k)
for c in range(3):  # iguala o tom dominante do papel, sem contar as sombras
    arr[..., c] *= PAPER[c] / np.percentile(arr[..., c][is_paper], 62)
crop = Image.fromarray(arr.clip(0, 255).astype('uint8'))
mask = Image.new('L', crop.size, 0)
ImageDraw.Draw(mask).rounded_rectangle((13, 12, crop.width - 14, crop.height - 13), 30, fill=255)
mask = mask.filter(ImageFilter.GaussianBlur(7))
base = Image.new('RGB', crop.size, PAPER); base.paste(crop, (0, 0), mask)
base = base.resize((base.width * 3, base.height * 3), Image.LANCZOS).filter(ImageFilter.UnsharpMask(2, 60, 2))

def icon(size, scale, path):
    img = Image.new('RGB', (size, size), PAPER)
    m = base.copy(); m.thumbnail((round(size * scale),) * 2, Image.LANCZOS)
    img.paste(m, ((size - m.width) // 2, (size - m.height) // 2))
    img.save(root / path, optimize=True); return img

big = icon(512, .98, 'icons/icon-512.png')
icon(192, .98, 'icons/icon-192.png'); icon(180, .98, 'icons/apple-touch-icon.png'); icon(48, 1.06, 'icons/favicon.png')
icon(512, .72, 'icons/icon-maskable-512.png')
logo = base.copy(); logo.thumbnail((620, 620), Image.LANCZOS); logo.save(root / 'images/logo.webp', quality=88)
# Selo da barra de status do Android: silhueta branca do monograma.
a = np.asarray(base).astype(float); ink = ((np.array(PAPER).mean() - a.mean(2)) - 55) / 60
s = Image.fromarray((ink.clip(0, 1) * 255).astype('uint8')).filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(5))
s.thumbnail((94, 94), Image.LANCZOS)
badge = Image.new('RGBA', (96, 96), (255, 255, 255, 0)); alpha = Image.new('L', (96, 96), 0)
alpha.paste(s, ((96 - s.width) // 2, 1)); badge.putalpha(alpha); badge.save(root / 'icons/badge-96.png')
if len(sys.argv) > 1:
    sheet = Image.new('RGB', (1100, 540), (32, 29, 18)); sheet.paste(big, (10, 10)); sheet.paste(Image.open(root / 'icons/icon-192.png'), (540, 10))
    sheet.paste(Image.open(root / 'icons/icon-maskable-512.png').resize((192, 192)), (750, 10)); sheet.paste(Image.open(root / 'icons/favicon.png'), (540, 220))
    sheet.paste(badge, (650, 220), badge); sheet.save(sys.argv[1])
