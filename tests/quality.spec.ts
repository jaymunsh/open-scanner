import { expect, test } from '@playwright/test';
import { DEV, fixture } from './helpers';
import { drawObliqueScene } from './scenes';

// 흔들림·빛 반사 검사와 책 모드 모서리 다듬기. dev 서버의 원본 모듈을 lab 페이지에서 직접 부른다.

test('흔들림: 선명한 사진은 통과, 흔들린 사진(움직임 번짐)은 걸린다', async ({ page }) => {
  await page.goto(`${DEV}/lab.html`);
  await page.route('**/doc.jpg', (r) => r.fulfill({ path: fixture }));
  const r = await page.evaluate(async (draw) => {
    const imp = (f: string) => import(/* @vite-ignore */ `/src/scan/${f}.ts`);
    const [{ loadOpenCV }, { inspect, SHARP_MIN }] = await Promise.all([imp('opencv'), imp('quality')]);
    const cv = await loadOpenCV();
    const out: Record<string, number> = { SHARP_MIN };
    /** 가로로 len px 끌린 움직임 번짐 */
    const smear = (src: CanvasImageSource & { width: number; height: number }, len: number) => {
      const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
      const g = c.getContext('2d')!;
      for (let i = 0; i < len; i++) { g.globalAlpha = 1 / (i + 1); g.drawImage(src, i - len / 2, i * 0.3); }
      return c;
    };
    const sharpOf = (c: HTMLCanvasElement, q: { x: number; y: number }[]) => {
      const m = cv.matFromImageData(c.getContext('2d')!.getImageData(0, 0, c.width, c.height));
      try { return inspect(cv, m, q, 1200).sharp; } finally { m.delete(); }
    };
    const bmp = await createImageBitmap(await (await fetch('/doc.jpg')).blob());
    const doc = document.createElement('canvas'); doc.width = bmp.width; doc.height = bmp.height;
    doc.getContext('2d')!.drawImage(bmp, 0, 0);
    const dq = [[1199, 1087], [2564, 1178], [2334, 3338], [445, 2899]].map(([x, y]) => ({ x, y }));
    out.doc = sharpOf(doc, dq);
    out.docBlur = sharpOf(smear(doc, 30), dq); // 3024px 사진에서 30px ≈ 1% 흔들림
    const ob = document.createElement('canvas'); ob.width = 1440; ob.height = 1920;
    const oq = new Function('c', 'W', 'H', 'F', `return (${draw})(c, W, H, F)`)(ob, 1440, 1920, 0.72 * 1920);
    out.scene = sharpOf(ob, oq);
    out.sceneBlur = sharpOf(smear(ob, 15), oq);
    // 글자가 거의 없는 빈 종이(노이즈만)도 흔들림으로 보지 않아야 한다
    const blank = document.createElement('canvas'); blank.width = 1440; blank.height = 1920;
    const g = blank.getContext('2d')!; g.fillStyle = '#333'; g.fillRect(0, 0, 1440, 1920);
    const id = g.getImageData(0, 0, 1440, 1920);
    let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 300; y < 1600; y++) for (let x = 300; x < 1140; x++) { const o = (y * 1440 + x) * 4, v = 200 + rnd() * 12; id.data[o] = id.data[o + 1] = id.data[o + 2] = v; }
    g.putImageData(id, 0, 0);
    out.blank = sharpOf(blank, [{ x: 300, y: 300 }, { x: 1140, y: 300 }, { x: 1140, y: 1600 }, { x: 300, y: 1600 }]);
    return out;
  }, drawObliqueScene.toString());
  console.log(JSON.stringify(r));
  for (const k of ['doc', 'scene', 'blank']) expect(r[k], k).toBeGreaterThan(r.SHARP_MIN);
  for (const k of ['docBlur', 'sceneBlur']) expect(r[k], k).toBeLessThan(r.SHARP_MIN);
});

test('빛 반사: 문서 안 하얗게 날아간 덩어리는 걸리고, 평소 종이는 통과', async ({ page }) => {
  await page.goto(`${DEV}/lab.html`);
  const r = await page.evaluate(async (draw) => {
    const imp = (f: string) => import(/* @vite-ignore */ `/src/scan/${f}.ts`);
    const [{ loadOpenCV }, { inspect, GLARE_MIN }] = await Promise.all([imp('opencv'), imp('quality')]);
    const cv = await loadOpenCV();
    const c = document.createElement('canvas'); c.width = 1440; c.height = 1920;
    const q = new Function('c', 'W', 'H', 'F', `return (${draw})(c, W, H, F)`)(c, 1440, 1920, 0.72 * 1920);
    const g = c.getContext('2d')!;
    const glareOf = () => {
      const m = cv.matFromImageData(g.getImageData(0, 0, 1440, 1920));
      try { return inspect(cv, m, q, 1200).glare; } finally { m.delete(); }
    };
    const clean = glareOf();
    // 형광등 반사: 문서 가운데 하얗게 날아간 타원 (가장자리는 부드럽게)
    const grad = g.createRadialGradient(720, 1000, 0, 720, 1000, 170);
    grad.addColorStop(0, '#fff'); grad.addColorStop(0.6, '#fff'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.beginPath(); g.ellipse(720, 1000, 170, 120, 0, 0, 7); g.fill();
    return { GLARE_MIN, clean, glare: glareOf() };
  }, drawObliqueScene.toString());
  console.log(JSON.stringify(r));
  expect(r.clean).toBeLessThan(r.GLARE_MIN);
  expect(r.glare).toBeGreaterThan(r.GLARE_MIN);
});

test('찍은 사진이 흔들렸으면 셔터 뒤 다시 찍을지 묻는다', async ({ page }) => {
  // 가상 카메라 프레임을 크게 번지게 보이도록 video에 CSS가 아닌 실제 프레임을 바꿀 수 없으므로, capture 결과의 warn으로 확인한다
  await page.goto(`${DEV}/lab.html`);
  await page.route('**/doc.jpg', (r) => r.fulfill({ path: fixture }));
  const warns = await page.evaluate(async () => {
    const imp = (f: string) => import(/* @vite-ignore */ `/src/scan/${f}.ts`);
    const { scan } = await imp('client');
    const bmp = await createImageBitmap(await (await fetch('/doc.jpg')).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height); const g = c.getContext('2d')!;
    g.drawImage(bmp, 0, 0);
    const sharp = await scan.capture([c.transferToImageBitmap()], false);
    const c2 = new OffscreenCanvas(bmp.width, bmp.height); const g2 = c2.getContext('2d')!;
    for (let i = 0; i < 30; i++) { g2.globalAlpha = 1 / (i + 1); g2.drawImage(bmp, i - 15, 0); }
    const blur = await scan.capture([c2.transferToImageBitmap()], false);
    return [sharp.warn, blur.warn, sharp.engine];
  });
  expect(warns).toEqual([null, 'blur', 'ai']);
});

test('책 모드: 휜 위아래 변의 모서리를 모서리 가까운 구간으로 다듬는다', async ({ page }) => {
  await page.goto(`${DEV}/lab.html`);
  const r = await page.evaluate(async () => {
    const imp = (f: string) => import(/* @vite-ignore */ `/src/scan/${f}.ts`);
    const [{ loadOpenCV }, { refineQuad }] = await Promise.all([imp('opencv'), imp('detect')]);
    const cv = await loadOpenCV();
    const W = 1920, H = 1440;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d')!;
    g.fillStyle = '#3b2f2a'; g.fillRect(0, 0, W, H);
    // 펼친 책: 바깥 모서리 넷, 위아래 변은 책등 쪽으로 갈수록 휜다(가운데가 60px 안쪽으로 처진 두 곡선)
    const TL = { x: 260, y: 230 }, TR = { x: 1680, y: 250 }, BR = { x: 1700, y: 1230 }, BL = { x: 240, y: 1210 };
    const sag = 60, mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const T = mid(TL, TR), B = mid(BL, BR);
    g.fillStyle = '#f1efe6'; g.beginPath();
    g.moveTo(TL.x, TL.y);
    g.quadraticCurveTo((TL.x + T.x) / 2, (TL.y + T.y) / 2 - 25, T.x, T.y + sag); // 왼쪽 쪽 윗변: 바깥은 살짝 솟고 책등에서 처진다
    g.quadraticCurveTo((T.x + TR.x) / 2, (T.y + TR.y) / 2 - 25, TR.x, TR.y);
    g.lineTo(BR.x, BR.y);
    g.quadraticCurveTo((B.x + BR.x) / 2, (B.y + BR.y) / 2 + 25, B.x, B.y - sag);
    g.quadraticCurveTo((BL.x + B.x) / 2, (BL.y + B.y) / 2 + 25, BL.x, BL.y);
    g.closePath(); g.fill();
    g.fillStyle = '#444';
    for (let y = 340; y < 1120; y += 26) { g.fillRect(360, y, 560, 7); g.fillRect(1000, y, 560, 7); }
    const truth = [TL, TR, BR, BL];
    // 거친 사각형: 작은 영상에서 찾은 것처럼 모서리마다 15~25px 어긋남
    const coarse = truth.map((p, i) => ({ x: p.x + [18, -22, 15, -20][i], y: p.y + [-16, 20, -24, 17][i] }));
    const m = cv.matFromImageData(g.getImageData(0, 0, W, H));
    const err = (q: { x: number; y: number }[]) => Math.max(...q.map((p, i) => Math.hypot(p.x - truth[i].x, p.y - truth[i].y)));
    try {
      return { coarse: err(coarse), doc: err(refineQuad(cv, m, coarse, false)), book: err(refineQuad(cv, m, coarse, true)) };
    } finally { m.delete(); }
  });
  console.log(JSON.stringify(r));
  expect(r.book, '책 다듬기 모서리 오차(px)').toBeLessThan(6);
  expect(r.book).toBeLessThan(r.coarse / 3);
  expect(r.book).toBeLessThan(r.doc);
});
