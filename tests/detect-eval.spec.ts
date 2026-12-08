// 모서리 인식 비교: 지금 방식(OpenCV 윤곽) vs AI(DocAligner) — 각각 원본에서 RANSAC 다듬기 전/후.
// 오너 장면(합성 2 + 카메라 사진 1)은 항상, SmartDoc 2015는 SMARTDOC=<폴더>가 있을 때만 (scripts/get-smartdoc.sh).
// 결과는 test-results/detect-eval.json과 콘솔 표. docs/detect-eval.md에 옮겨 적는다.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { DEV, fixture } from './helpers';
import { drawObliqueScene, drawWoodScene, WOOD_PAPER } from './scenes';

type P = { x: number; y: number };
const METHODS = ['opencv', 'opencv+ransac', 'ai', 'ai+ransac'] as const;
type Out = { quads: Record<(typeof METHODS)[number], P[] | null>; ms: { opencvLive: number; aiLive: number; refine: number } };

// ── 넓이 IoU (볼록 다각형을 정답 사각형으로 자른다: Sutherland–Hodgman) ──
const area = (p: P[]) => Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;
function clip(subject: P[], clipper: P[]): P[] {
  const sgn = area(clipper) && clipper.reduce((s, a, i) => { const b = clipper[(i + 1) % clipper.length]; return s + a.x * b.y - b.x * a.y; }, 0) > 0 ? 1 : -1;
  let out = subject;
  for (let i = 0; i < clipper.length && out.length; i++) {
    const a = clipper[i], b = clipper[(i + 1) % clipper.length];
    const inside = (p: P) => sgn * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) >= 0;
    const cut = (p: P, q: P) => {
      const d1 = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x), d2 = (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
      const t = d1 / (d1 - d2);
      return { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) };
    };
    const inp = out; out = [];
    inp.forEach((p, j) => {
      const q = inp[(j + 1) % inp.length];
      if (inside(q)) { if (!inside(p)) out.push(cut(p, q)); out.push(q); } else if (inside(p)) out.push(cut(p, q));
    });
  }
  return out;
}
export function iou(a: P[], truth: P[]) {
  const i = area(clip(a, truth));
  return i / (area(a) + area(truth) - i);
}
/** 네 모서리 평균 거리 / 정답 사각형 대각선(긴 쪽). 문서가 90° 돌아가 찍히면 '왼위'가 달라지므로 시작 모서리를 돌려 가며 가장 작은 값 */
const cornerErr = (a: P[], t: P[]) => Math.min(...[0, 1, 2, 3].map((r) => a.reduce((s, p, i) => s + Math.hypot(p.x - t[(i + r) % 4].x, p.y - t[(i + r) % 4].y), 0))) / 4
  / Math.max(Math.hypot(t[0].x - t[2].x, t[0].y - t[2].y), Math.hypot(t[1].x - t[3].x, t[1].y - t[3].y));

/** 브라우저(dev 서버의 원본 모듈)에서 한 장을 네 방식으로 잰다. url 이미지 또는 장면 그리기. */
async function setup(page: Page) {
  await page.goto(`${DEV}/lab.html`);
  await page.evaluate(async () => {
    const imp = (f: string) => import(/* @vite-ignore */ `/src/scan/${f}.ts`);
    const [{ loadOpenCV }, det, { aiDetect, aiRefineLimit, loadAI }] = await Promise.all([imp('opencv'), imp('detect'), imp('ai')]);
    const cv = await loadOpenCV();
    await loadAI();
    const w = window as unknown as Record<string, unknown>;
    w.__measure = async (c: HTMLCanvasElement | ImageBitmap, minArea = 0.15) => {
      const W = c.width, H = c.height;
      const oc = new OffscreenCanvas(W, H); const g = oc.getContext('2d')!; g.drawImage(c, 0, 0);
      const full = cv.matFromImageData(g.getImageData(0, 0, W, H));
      const k = det.DETECT_SIZE / Math.min(W, H);
      const small = new cv.Mat(); cv.resize(full, small, new cv.Size(0, 0), k, k, cv.INTER_AREA);
      const up = (q: P[] | null) => q && q.map((p) => ({ x: p.x / k, y: p.y / k }));
      let t = performance.now();
      const oc1 = up(det.detectQuad(cv, small, false, minArea)); const opencvLive = performance.now() - t;
      t = performance.now();
      const ai1 = up((await aiDetect(cv, small, minArea))?.quad ?? null); const aiLive = performance.now() - t;
      t = performance.now();
      const oc2 = oc1 && det.refineQuad(cv, full, oc1); const refine = performance.now() - t;
      const ai2 = ai1 && det.refineQuad(cv, full, ai1, false, aiRefineLimit(W, H));
      [full, small].forEach((m) => m.delete());
      return { quads: { opencv: oc1, 'opencv+ransac': oc2, ai: ai1, 'ai+ransac': ai2 }, ms: { opencvLive, aiLive, refine } };
    };
  });
}

type Row = { name: string; truth: P[]; out: Out };
function summarize(rows: Row[]) {
  const med = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; };
  return Object.fromEntries(METHODS.map((m) => {
    const iouS = rows.map((r) => (r.out.quads[m] ? iou(r.out.quads[m]!, r.truth) : 0));
    const errS = rows.filter((r) => r.out.quads[m]).map((r) => cornerErr(r.out.quads[m]!, r.truth));
    return [m, {
      n: rows.length,
      found: rows.filter((r) => r.out.quads[m]).length / rows.length,
      meanIoU: iouS.reduce((s, x) => s + x, 0) / rows.length,
      good: iouS.filter((x) => x >= 0.9).length / rows.length, // IoU 0.9 이상 비율
      medCornerErrPct: 100 * med(errS),
      p90CornerErrPct: 100 * [...errS].sort((a, b) => a - b)[Math.floor(errS.length * 0.9)],
    }];
  }));
}
const timing = (rows: Row[]) => {
  const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
  return { opencvLive: med(rows.map((r) => r.out.ms.opencvLive)), aiLive: med(rows.map((r) => r.out.ms.aiLive)), refine: med(rows.map((r) => r.out.ms.refine)) };
};

test('모서리 인식 비교: 오너 장면 + (있으면) SmartDoc 2015', async ({ page }) => {
  test.setTimeout(3_600_000);
  await setup(page);
  const owner: Row[] = [];
  // 1) 나뭇결 + 집게 (합성)
  owner.push({ name: 'wood-clip', truth: WOOD_PAPER, out: await page.evaluate(async ([paper, draw]) => {
    const c = document.createElement('canvas'); c.width = 1440; c.height = 1920;
    new Function('c', 'paper', `(${draw})(c, paper)`)(c, paper);
    return (window as unknown as { __measure: (c: HTMLCanvasElement) => Promise<Out> }).__measure(c);
  }, [WOOD_PAPER, drawWoodScene.toString()] as const) });
  // 2) 비스듬히 + 집게 (합성 3D)
  const ob = await page.evaluate(async (draw) => {
    const c = document.createElement('canvas'); c.width = 1440; c.height = 1920;
    const truth = new Function('c', 'W', 'H', 'F', `return (${draw})(c, W, H, F)`)(c, 1440, 1920, 0.72 * 1920);
    return { truth, out: await (window as unknown as { __measure: (c: HTMLCanvasElement) => Promise<Out> }).__measure(c) };
  }, drawObliqueScene.toString());
  owner.push({ name: 'oblique-clip', ...ob });
  // 3) 카메라로 찍은 A4 (tests/fixtures/document.jpg, 손으로 찍은 모서리)
  await page.route('**/eval-img/**', (r) => r.fulfill({ path: decodeURIComponent(new URL(r.request().url()).pathname.slice('/eval-img/'.length)) }));
  const measureUrl = (p: string, minArea = 0.15) => page.evaluate(async ([u, minArea]) => {
    const b = await createImageBitmap(await (await fetch(u)).blob(), { imageOrientation: 'from-image' });
    return (window as unknown as { __measure: (c: ImageBitmap, a: number) => Promise<Out> }).__measure(b, minArea);
  }, [`/eval-img/${encodeURIComponent(p)}`, minArea] as const);
  owner.push({ name: 'document.jpg', truth: [[1199, 1087], [2564, 1178], [2334, 3338], [445, 2899]].map(([x, y]) => ({ x, y })), out: await measureUrl(join(process.cwd(), fixture)) });

  const result: Record<string, unknown> = { owner: { rows: owner.map((r) => ({ name: r.name, ...Object.fromEntries(METHODS.map((m) => [m, r.out.quads[m] ? +iou(r.out.quads[m]!, r.truth).toFixed(4) : 0])) })), summary: summarize(owner), ms: timing(owner) } };

  // 4) SmartDoc 2015 Challenge 1: 배경 5종 × 문서 30개 영상에서 STEP장마다 한 장
  const dir = process.env.SMARTDOC;
  if (dir) {
    const STEP = Number(process.env.SMARTDOC_STEP ?? 25);
    const lines = gunzipSync(readFileSync(join(dir, 'metadata.csv.gz'))).toString().trim().split('\n').slice(1);
    const rows: (Row & { bg: string })[] = [];
    for (const [i, line] of lines.entries()) {
      if (i % STEP) continue;
      const f = line.split(',');
      const n = (k: number) => Number(f[k]);
      // 열: tl, bl, br, tr → 왼위·오른위·오른아래·왼아래
      const truth = [{ x: n(11), y: n(12) }, { x: n(17), y: n(18) }, { x: n(15), y: n(16) }, { x: n(13), y: n(14) }];
      // SmartDoc 문서는 화면의 7~16%로 작게 찍혀 있어(1920×1080 가로), 앱의 최소 넓이 15% 대신 5%로 잰다
      rows.push({ name: f[7], bg: f[0], truth, out: await measureUrl(join(dir, f[7]), 0.05) });
    }
    const byBg = Object.fromEntries([...new Set(rows.map((r) => r.bg))].map((bg) => [bg, summarize(rows.filter((r) => r.bg === bg))]));
    result.smartdoc = { step: STEP, summary: summarize(rows), byBg, ms: timing(rows) };
  }
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/detect-eval.json', JSON.stringify(result, null, 1));
  console.log(JSON.stringify(result, null, 1));
  expect(owner.length).toBe(3);
});
