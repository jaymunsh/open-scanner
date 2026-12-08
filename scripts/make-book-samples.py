"""휜 책(펼친 두 쪽) 합성 샘플을 만든다. tests/fixtures/book-*.jpg

페이지를 가운데(책등)에서 위로 말려 올라가는 곡면으로 보고 핀홀 카메라로 찍은 것처럼 그린다.
실행: python3 scripts/make-book-samples.py  (numpy, Pillow 필요)
"""
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

FONT = '/System/Library/Fonts/AppleSDGothicNeo.ttc'
TEXT = ('책을 펼쳐 찍으면 가운데로 갈수록 글줄이 휘어 보인다. 이 샘플은 그 모습을 흉내 낸 것으로, '
        '글줄을 찾아 곡면을 추정한 뒤 평평하게 다시 그리는 방식을 시험한다. Open Scanner는 '
        '브라우저 안에서만 처리하며 서버로 사진을 보내지 않는다. 문서 스캔 앱은 보통 모서리 인식, '
        '원근 보정, 조명 평탄화, 그리고 책이라면 휜 페이지 펴기를 차례로 한다. ')


def page_texture(w, h, seed, title):
    rng = np.random.default_rng(seed)
    im = Image.new('RGB', (w, h), '#f6f3ea')
    d = ImageDraw.Draw(im)
    d.text((90, 80), title, font=ImageFont.truetype(FONT, 46), fill='#202020')
    f = ImageFont.truetype(FONT, 30)
    words = (TEXT * 20).split(' ')
    y, i = 180, int(rng.integers(0, 40))
    while y < h - 110:
        line = ''
        while d.textlength(line + words[i % len(words)] + ' ', font=f) < w - 180:
            line += words[i % len(words)] + ' '
            i += 1
        d.text((90, y), line, font=f, fill='#2a2a2a')
        y += 46
        if rng.random() < 0.1:
            y += 30  # 문단 사이
    d.text((w // 2 - 20, h - 70), str(seed), font=f, fill='#555')
    return np.asarray(im).astype(np.float32)


def render(out, curl, tilt, seed, size=(4032, 3024)):
    PW, PH = 1100, 1560  # 페이지 한 쪽 (텍스처 px)
    tex = np.concatenate([page_texture(PW, PH, seed, '제 1 장'), page_texture(PW, PH, seed + 1, '제 2 장')], axis=1)
    BW, BH = size
    f, D = 2900.0, 2500.0  # 초점거리, 카메라 높이 (px 단위)
    # 곡면: 책등(u=0)에서 z=0, 바깥으로 갈수록 curl만큼 솟았다 평평해진다
    X = np.linspace(-PW * 1.05, PW * 1.05, 20001)
    z = curl * (1 - (1 - np.minimum(np.abs(X) / PW, 1)) ** 3)
    dz = np.gradient(z, X)
    arc = np.cumsum(np.sqrt(1 + dz ** 2)) * (X[1] - X[0])
    arc -= np.interp(0, X, arc)  # 책등에서 0, 부호 있는 호 길이
    xs_img = f * X / (D - z)  # 영상 x (가운데 기준)
    yy, xx = np.mgrid[0:BH, 0:BW].astype(np.float32)
    cx, cy = BW / 2, BH / 2 + 40
    Xp = np.interp(xx - cx, xs_img, X)
    zp = np.interp(Xp, X, z)
    u = np.interp(Xp, X, arc)
    Yp = (yy - cy) * (D - zp) / f
    tu, tv = u + PW, Yp + PH / 2  # 텍스처 좌표
    inside = (tu >= 0) & (tu < 2 * PW - 1) & (tv >= 0) & (tv < PH - 1)
    tu0, tv0 = np.clip(tu, 0, 2 * PW - 2), np.clip(tv, 0, PH - 2)
    x0, y0 = tu0.astype(int), tv0.astype(int)
    ax, ay = (tu0 - x0)[..., None], (tv0 - y0)[..., None]
    img = (tex[y0, x0] * (1 - ax) * (1 - ay) + tex[y0, x0 + 1] * ax * (1 - ay)
           + tex[y0 + 1, x0] * (1 - ax) * ay + tex[y0 + 1, x0 + 1] * ax * ay)
    shade = 0.55 + 0.45 * (1 - np.exp(-np.abs(u) / 90))  # 책등 그림자
    img *= shade[..., None]
    rng = np.random.default_rng(seed)
    bg = (rng.normal(0, 6, (BH, BW, 3)) + [70, 62, 55]).astype(np.float32)
    img = np.where(inside[..., None], img, bg).clip(0, 255).astype(np.uint8)
    im = Image.fromarray(img)
    if tilt:  # 살짝 비스듬히 찍은 것처럼
        k = tilt
        im = im.transform(im.size, Image.PERSPECTIVE, (1 + k * 0.1, k * 0.05, -k * 150, k * 0.02, 1 + k * 0.08, -k * 120, k * 3e-5, k * 2e-5), Image.BICUBIC, fillcolor=(70, 62, 55))
    im.filter(ImageFilter.GaussianBlur(1.0)).save(out, quality=82)


render('tests/fixtures/book-gentle.jpg', curl=260, tilt=0, seed=3)
render('tests/fixtures/book-strong.jpg', curl=480, tilt=1.0, seed=7)


def page_turn_video(out, size=(320, 240)):
    """자동 촬영 테스트용 가상 카메라 영상: 책 A(1.7초) → 손(0.2초) → 책 B → 손 … (약 30fps로 재생)"""
    import io
    a = Image.open('tests/fixtures/book-gentle.jpg').resize(size)
    b = Image.open('tests/fixtures/book-strong.jpg').resize(size)
    def hand(im):
        im = im.copy()
        ImageDraw.Draw(im).ellipse([size[0] * 0.2, size[1] * 0.1, size[0] * 0.9, size[1] * 1.3], fill=(190, 140, 110))
        return im
    frames = [a] * 50 + [hand(a)] * 6 + [b] * 50 + [hand(b)] * 6
    with open(out, 'wb') as f:
        for im in frames:
            buf = io.BytesIO()
            im.save(buf, 'JPEG', quality=60)
            f.write(buf.getvalue())


page_turn_video('tests/fixtures/book-turn.mjpeg')
