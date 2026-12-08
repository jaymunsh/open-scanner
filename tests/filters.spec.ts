import { expect, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { DEV } from './helpers';

// 필터 평가: 12MP(3024×4032) 장면 두 개를 브라우저에서 그려 Worker로 처리한다.
//  - table: 표가 있는 인쇄 문서 + 그림자 + 집게 (오너 문서 사진을 흉내)
//  - mixed: 글 + 사진 + 빨간 도장 + 파란 서명
// FILTERS_OUT=docs/filters 를 주면 필터별 결과 JPEG와 results.json을 거기에 쓴다.

/** 브라우저 안에서 장면을 그려 JPEG base64로 돌려준다 */
function drawScene(kind: 'table' | 'mixed') {
  const W = 3024, H = 4032;
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext('2d')!;
  let seed = kind === 'table' ? 3 : 5;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#6b5a48'; g.fillRect(0, 0, W, H); // 책상
  g.save();
  g.translate(W / 2, H / 2); g.rotate(-0.025);
  const pw = 2640, ph = 3734; // A4
  g.translate(-pw / 2, -ph / 2);
  g.fillStyle = '#f1efe8'; g.fillRect(0, 0, pw, ph);
  g.fillStyle = '#1c1c1c';
  g.font = 'bold 84px sans-serif';
  g.fillText(kind === 'table' ? '2026년 하반기 업무 보고서' : '계약 확인서 (사진 첨부)', 180, 300);
  g.font = '40px sans-serif';
  const words = '본 문서는 스캔 품질 평가를 위한 예시입니다. 글자 가장자리는 매끄러워야 하고 작은 점과 잡티는 없어야 합니다. The quick brown fox jumps over the lazy dog 0123456789.'.split(' ');
  const para = (y0: number, lines: number, x0 = 180, x1 = pw - 180) => {
    for (let i = 0; i < lines; i++) {
      let x = x0;
      const y = y0 + i * 62;
      while (true) {
        const w = words[Math.floor(rnd() * words.length)];
        const ww = g.measureText(w + ' ').width;
        if (x + ww > x1) break;
        g.fillText(w, x, y); x += ww;
      }
    }
  };
  if (kind === 'table') {
    para(420, 8);
    const x0 = 180, y0 = 980, cw = (pw - 360) / 5, rh = 110;
    g.fillStyle = '#d9d9d6'; g.fillRect(x0, y0, pw - 360, rh); // 머리줄 음영
    g.strokeStyle = '#222'; g.lineWidth = 4;
    for (let r = 0; r <= 12; r++) { g.beginPath(); g.moveTo(x0, y0 + r * rh); g.lineTo(pw - 180, y0 + r * rh); g.stroke(); }
    for (let k = 0; k <= 5; k++) { g.beginPath(); g.moveTo(x0 + k * cw, y0); g.lineTo(x0 + k * cw, y0 + 12 * rh); g.stroke(); }
    g.fillStyle = '#1c1c1c'; g.font = 'bold 40px sans-serif';
    ['항목', '1분기', '2분기', '3분기', '합계'].forEach((t, k) => g.fillText(t, x0 + k * cw + 30, y0 + 70));
    g.font = '38px sans-serif';
    for (let r = 1; r < 12; r++) for (let k = 0; k < 5; k++) g.fillText(k ? (rnd() * 99999).toFixed(0).padStart(5, '0') : `품목 ${r}`, x0 + k * cw + 30, y0 + r * rh + 70);
    para(2420, 18);
  } else {
    para(420, 6);
    // 사진: 하늘·산·해 (연속 톤)
    const px = 180, py = 860, pW = 1400, pH = 1000;
    const sky = g.createLinearGradient(0, py, 0, py + pH);
    sky.addColorStop(0, '#5d8fd0'); sky.addColorStop(0.6, '#cfe1f2'); sky.addColorStop(1, '#7a9a5a');
    g.fillStyle = sky; g.fillRect(px, py, pW, pH);
    g.fillStyle = '#f4c542'; g.beginPath(); g.arc(px + 1100, py + 250, 120, 0, 7); g.fill();
    g.fillStyle = '#4b6640'; g.beginPath(); g.moveTo(px, py + pH); g.lineTo(px + 400, py + 450); g.lineTo(px + 800, py + pH); g.fill();
    g.fillStyle = '#6d7f55'; g.beginPath(); g.moveTo(px + 500, py + pH); g.lineTo(px + 1000, py + 520); g.lineTo(px + pW, py + pH); g.fill();
    g.fillStyle = '#1c1c1c'; g.font = '40px sans-serif';
    para(900, 15, px + pW + 80);
    para(2000, 16);
    // 빨간 도장
    g.strokeStyle = '#d0262d'; g.fillStyle = '#d0262d'; g.lineWidth = 14;
    g.beginPath(); g.arc(pw - 520, ph - 520, 150, 0, 7); g.stroke();
    g.font = 'bold 110px serif'; g.fillText('印', pw - 575, ph - 480);
    // 파란 서명
    g.strokeStyle = '#1f3fa8'; g.lineWidth = 9; g.beginPath();
    for (let t = 0; t <= 1; t += 0.005) g.lineTo(300 + t * 900, ph - 520 + Math.sin(t * 22) * 70 * (1 - t) + t * 40);
    g.stroke();
  }
  g.restore();
  // 집게 (table): 종이 윗변에 걸친 검은 집게
  if (kind === 'table') {
    g.fillStyle = '#151515'; g.fillRect(1300, 80, 420, 260);
    g.fillStyle = '#9a9a9a'; g.fillRect(1380, 20, 26, 120); g.fillRect(1614, 20, 26, 120);
  }
  // 그림자: 왼쪽 위에서 손·폰 그림자
  const sh = g.createRadialGradient(0, 0, 400, 0, 0, 3400);
  sh.addColorStop(0, 'rgba(0,0,0,0.45)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = sh; g.fillRect(0, 0, W, H);
  // 카메라 느낌: 살짝 흐리고 잡음
  const c2 = new OffscreenCanvas(W, H);
  const g2 = c2.getContext('2d')!;
  g2.filter = 'blur(1.6px)'; g2.drawImage(c, 0, 0);
  const img = g2.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * 18; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g2.putImageData(img, 0, 0);
  return c2;
}

test('필터: 12MP 장면 전후 비교와 처리 시간', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto(`${DEV}/lab.html`);
  const rows = await page.evaluate(async (draw) => {
    const path = '/src/scan/client.ts';
    const { scan } = await import(/* @vite-ignore */ path) as typeof import('../src/scan/client');
    const enhancePath = '/src/scan/enhance.ts';
    const { FILTERS } = await import(/* @vite-ignore */ enhancePath) as typeof import('../src/scan/enhance');
    const drawScene = new Function(`return (${draw})`)();
    const b64 = async (b: Blob) => { const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
    // 이미지 밝기 표본: 사진 칸 가운데(mixed)에서 중간 밝기 비율
    const midTone = async (b: Blob, fx: number, fy: number) => {
      const bm = await createImageBitmap(b);
      const c = new OffscreenCanvas(bm.width, bm.height);
      const g = c.getContext('2d')!; g.drawImage(bm, 0, 0);
      const d = g.getImageData(Math.round(bm.width * fx), Math.round(bm.height * fy), 80, 80).data;
      let n = 0; for (let i = 0; i < d.length; i += 4) { const v = (d[i] + d[i + 1] + d[i + 2]) / 3; if (v > 40 && v < 215) n++; }
      return n / (d.length / 4);
    };
    await scan.ready();
    const out = [];
    for (const kind of ['table', 'mixed'] as const) {
      const scene: OffscreenCanvas = drawScene(kind);
      const blob = await scene.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
      const found = await scan.find(blob, false);
      const quad = found.quad!;
      for (const f of FILTERS) {
        await scan.process(blob, quad, f.id); // 한 번 데운다
        const t = performance.now();
        const r = await scan.process(blob, quad, f.id);
        const ms = Math.round(performance.now() - t);
        out.push({ scene: kind, filter: f.id, ms, w: r.width, h: r.height, photoMid: kind === 'mixed' ? await midTone(r.image, 0.25, 0.32) : undefined, image: await b64(r.image) });
      }
      out.push({ scene: kind, filter: 'input', ms: 0, w: scene.width, h: scene.height, image: await b64(blob) });
    }
    return out;
  }, drawScene.toString());
  const dir = process.env.FILTERS_OUT;
  if (dir) mkdirSync(dir, { recursive: true });
  const table = rows.map(({ image, ...r }) => {
    if (dir) writeFileSync(`${dir}/${r.scene}-${r.filter}.jpg`, Buffer.from(image, 'base64'));
    return r;
  });
  console.log(JSON.stringify(table));
  if (dir) writeFileSync(`${dir}/results.json`, JSON.stringify(table, null, 1) + '\n');
  const bwMixed = table.find((r) => r.scene === 'mixed' && r.filter === 'bw');
  expect(bwMixed?.photoMid).toBeGreaterThan(0.5); // 흑백에서도 사진은 이진화하지 않고 톤을 남긴다
});

/** 획 많은 한글 작은 글씨(9~10pt @300dpi)를 흐림·잡음과 함께 그린다. 깨끗한 원본의 글자 화소 비율도 돌려준다. */
function drawDenseHangul(px: number) {
  const W = 2480, H = 3508; // A4 300dpi
  const draw = (g: OffscreenCanvasRenderingContext2D) => {
    g.fillStyle = '#f1efe8'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#1c1c1c'; g.font = `${px}px sans-serif`;
    for (let y = 120; y < H - 80; y += px * 1.6) g.fillText('글를뺄쀍 鬱 글자 를를 뺄셈 쀍쀍 휋 글를뺄쀍 글자를', 80, y);
  };
  const clean = new OffscreenCanvas(W, H);
  const gc = clean.getContext('2d')!;
  draw(gc);
  const d0 = gc.getImageData(0, 0, W, H).data;
  let ink = 0;
  for (let i = 0; i < d0.length; i += 4) if (d0[i] < 128) ink++;
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext('2d')!;
  g.filter = 'blur(1.6px)'; g.drawImage(clean, 0, 0);
  const img = g.getImageData(0, 0, W, H);
  let seed = 9;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < img.data.length; i += 4) { const n = (rnd() - 0.5) * 18; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
  g.putImageData(img, 0, 0);
  let blurred = 0;
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i] < 128) blurred++;
  return { canvas: c, ink: ink / (W * H), blurred: blurred / (W * H) };
}

test('흑백: 작은 글씨·획 많은 한글의 속이 메워지지 않는다 (획 두께 유지)', async ({ page }) => {
  await page.goto(`${DEV}/lab.html`);
  const rows = await page.evaluate(async (draw) => {
    const path = '/src/scan/client.ts';
    const { scan } = await import(/* @vite-ignore */ path) as typeof import('../src/scan/client');
    const drawDense = new Function(`return (${draw})`)();
    const out = [];
    for (const px of [37, 42]) { // 9pt, 10pt @300dpi
      const { canvas, ink, blurred } = drawDense(px);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      const quad = [{ x: 0, y: 0 }, { x: canvas.width, y: 0 }, { x: canvas.width, y: canvas.height }, { x: 0, y: canvas.height }];
      const r = await scan.process(blob, quad as never, 'bw');
      const bm = await createImageBitmap(r.image);
      const c = new OffscreenCanvas(bm.width, bm.height);
      const g = c.getContext('2d')!; g.drawImage(bm, 0, 0);
      const d = g.getImageData(0, 0, bm.width, bm.height).data;
      let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++;
      let png: string | undefined;
      if (px === 37) { // 비교용: 왼쪽 위 일부를 1:1로 (위: 결과, 아래: 입력)
        const z = new OffscreenCanvas(700, 260);
        z.getContext('2d')!.drawImage(bm, 60, 70, 700, 260, 0, 0, 700, 260);
        z.getContext('2d')!.drawImage(canvas, 60, 70, 700, 130, 0, 130, 700, 130); // 아래 절반: 같은 곳의 입력
        const u = new Uint8Array(await (await z.convertToBlob({ type: 'image/png' })).arrayBuffer());
        let s = ''; for (const x of u) s += String.fromCharCode(x);
        png = btoa(s);
      }
      out.push({ px, ratio: n / (bm.width * bm.height) / ink, oracle: blurred / ink, png });
    }
    return out;
  }, drawDenseHangul.toString());
  const dir = process.env.FILTERS_OUT;
  for (const r of rows) if (dir && r.png) writeFileSync(`${dir}/hangul-${r.px}px-bw.png`, Buffer.from(r.png, 'base64'));
  console.log('글자 화소 비율 (결과 / 깨끗한 원본)', JSON.stringify(rows.map(({ png: _, ...r }) => r)));
  for (const r of rows) expect(r.ratio).toBeLessThan(1.15); // 굵어져 속이 메워지면 커진다
  for (const r of rows) expect(r.ratio).toBeGreaterThan(0.8); // 너무 가늘어져 끊기면 작아진다
});
