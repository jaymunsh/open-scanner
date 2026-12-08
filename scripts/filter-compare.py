# 필터 전후 비교 이미지: tests/filters.spec.ts가 FILTERS_OUT에 쓴 결과 두 벌(이전/새)을 나란히 붙인다.
# python3 scripts/filter-compare.py <이전 폴더> <새 폴더> docs/filters
import sys
from PIL import Image, ImageDraw, ImageFont

before, after, out = sys.argv[1:4]
font = ImageFont.truetype('/System/Library/Fonts/AppleSDGothicNeo.ttc', 34)

def label(im, text):
    c = Image.new('RGB', (im.width, im.height + 56), 'white')
    c.paste(im, (0, 56))
    ImageDraw.Draw(c).text((8, 8), text, fill='black', font=font)
    return c

def page(path, text, h=1100):
    im = Image.open(path).convert('RGB')
    return label(im.resize((round(im.width * h / im.height), h), Image.LANCZOS), text)

def row(panels, gap=24):
    c = Image.new('RGB', (sum(p.width for p in panels) + gap * (len(panels) - 1), max(p.height for p in panels)), 'white')
    x = 0
    for p in panels:
        c.paste(p, (x, 0))
        x += p.width + gap
    return c

ZOOM = {'table': (220, 380, 360, 200), 'mixed': (180, 3200, 360, 200)}  # 1:1에서 자를 곳 (x, y, w, h)
for s in ['table', 'mixed']:
    row([page(f'{after}/{s}-input.jpg', '찍은 사진(12MP)'), page(f'{before}/{s}-bw.jpg', '이전 흑백'),
         page(f'{after}/{s}-bw.jpg', '새 흑백'), page(f'{after}/{s}-gray.jpg', '새 회색조')]).save(f'{out}/{s}-compare.jpg', quality=85)
    x, y, w, h = ZOOM[s]
    zoom = lambda d: Image.open(f'{d}/{s}-bw.jpg').convert('RGB').crop((x, y, x + w, y + h)).resize((w * 3, h * 3), Image.NEAREST)
    row([label(zoom(before), '이전 흑백 (3배, 보간 없이)'), label(zoom(after), '새 흑백 (3배, 보간 없이)')]).save(f'{out}/{s}-zoom.png')
