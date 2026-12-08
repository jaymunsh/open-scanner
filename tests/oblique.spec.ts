import { expect, test } from '@playwright/test';
import { A4, DEV } from './helpers';

// 오너 iPhone 재시험 장면을 흉내 낸다: 어두운 책상 위 A4 묶음을 앞쪽에서 비스듬히(약 35°) 찍음,
// 윗변에 반짝이는 집게, 아래로 살짝 밀린 밑장들. 실제 3D 투영으로 그린다(초점거리는 앱 가정값 0.75와 일부러 다르게 0.72).
const W = 1440, H = 1920, F = 0.72 * H;

function drawScene(c: HTMLCanvasElement, W: number, H: number, F: number) {
  const g = c.getContext('2d')!;
  const rad = Math.PI / 180, pitch = 35 * rad, roll = 4 * rad, yaw = 3 * rad;
  // 종이 좌표(mm, 가운데 원점, y 아래로) → 화면 px
  const P = (x: number, y: number) => {
    let X = x * Math.cos(yaw), Y = y, Z = x * Math.sin(yaw);
    [Y, Z] = [Y * Math.cos(pitch), -Y * Math.sin(pitch) + Z * Math.cos(pitch) + 420];
    [X, Y] = [X * Math.cos(roll) - Y * Math.sin(roll), X * Math.sin(roll) + Y * Math.cos(roll)];
    return { x: W / 2 + F * X / Z, y: H / 2 + 60 + F * Y / Z };
  };
  const poly = (pts: [number, number][], fill: string) => {
    g.fillStyle = fill; g.beginPath();
    pts.forEach(([x, y]) => { const p = P(x, y); g.lineTo(p.x, p.y); });
    g.closePath(); g.fill();
  };
  const rect = (x0: number, y0: number, x1: number, y1: number, fill: string) => poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], fill);
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#2a2b2f'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '90,90,100'},0.25)`; g.fillRect(rnd() * W, rnd() * H, 3, 3); }
  for (let k = 3; k >= 1; k--) rect(-105 + k * 0.3, -148.5 + k * 0.5, 105 + k * 0.3, 148.5 + k * 0.5, k % 2 ? '#d6d6d2' : '#e4e4df'); // 밑장
  rect(-105, -148.5, 105, 148.5, '#f3f2ec');
  rect(-80, -128, 40, -121, '#222'); // 제목
  for (let y = -110; y < 130; y += 6.5) rect(-82, y, -82 + 120 + rnd() * 45, y + 1.6, '#333'); // 글줄
  rect(-84, -40, 84, -39.4, '#444'); rect(-84, 20, 84, 20.6, '#444'); // 가로 괘선
  rect(28, -160, 72, -132, '#b9bcc2'); // 집게: 윗변 밖으로 튀어나온다
  rect(32, -158, 68, -150, '#eceef2');
  rect(44, -172, 56, -160, '#8d9096');
  return [[-105, -148.5], [105, -148.5], [105, 148.5], [-105, 148.5]].map(([x, y]) => P(x, y));
}

test('비스듬히 찍은 A4 묶음(집게, 어두운 책상): 비율 A4 1% 이내, 글줄 기울기 0.5° 이내', async ({ page }) => {
  await page.goto(`${DEV}/lab.html`);
  const r = await page.evaluate(async ([W, H, F, draw]) => {
    const imp = (f: string) => import(/* @vite-ignore */ `/src/scan/${f}.ts`);
    const { scan } = await imp('client');
    const { loadOpenCV } = await imp('opencv');
    const { deskew, pageAspect, snapPaper, tooTilted } = await imp('detect');
    const cv = await loadOpenCV();
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const truth = new Function('c', 'W', 'H', 'F', `return (${draw})(c, W, H, F)`)(c, W, H, F) as { x: number; y: number }[];
    const blob: Blob = await new Promise((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.9));
    const found = await scan.find(blob, false);
    const out = await scan.process(blob, found.quad, 'original', false);
    const bmp = await createImageBitmap(out.image);
    const oc = new OffscreenCanvas(bmp.width, bmp.height);
    oc.getContext('2d')!.drawImage(bmp, 0, 0);
    const mat = cv.matFromImageData(oc.getContext('2d')!.getImageData(0, 0, bmp.width, bmp.height));
    /** 글줄(긴 검은 막대) 기울기 중앙값, 도. 시계 방향 + */
    const lineAngle = (m: typeof mat) => {
      const gray = new cv.Mat(), bin = new cv.Mat(), cs = new cv.MatVector(), h = new cv.Mat();
      cv.cvtColor(m, gray, cv.COLOR_RGBA2GRAY);
      cv.threshold(gray, bin, 110, 255, cv.THRESH_BINARY_INV);
      cv.findContours(bin, cs, h, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
      const a: number[] = [];
      for (let i = 0; i < cs.size(); i++) {
        const ct = cs.get(i);
        const pts = ct.data32S, n = pts.length / 2;
        let x0 = Infinity, x1 = -Infinity;
        for (let k = 0; k < n; k++) { x0 = Math.min(x0, pts[2 * k]); x1 = Math.max(x1, pts[2 * k]); }
        if (x1 - x0 > m.cols * 0.3) {
          const line = new cv.Mat();
          cv.fitLine(ct, line, cv.DIST_L2, 0, 0.01, 0.01);
          a.push(Math.atan2(line.data32F[1], line.data32F[0]) * 180 / Math.PI);
          line.delete();
        }
        ct.delete();
      }
      [gray, bin, cs, h].forEach((x) => x.delete());
      const n = a.map((x) => (x > 90 ? x - 180 : x < -90 ? x + 180 : x)).sort((p, q) => p - q);
      return { n: n.length, deg: n[n.length >> 1] };
    };
    const after = lineAngle(mat);
    // 기울기 바로잡기 따로 확인: 결과를 2° 돌려 놓고 다시 편다
    const R = cv.getRotationMatrix2D(new cv.Point(mat.cols / 2, mat.rows / 2), 2, 1);
    const tilted = new cv.Mat();
    cv.warpAffine(mat, tilted, R, new cv.Size(mat.cols, mat.rows), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
    const fixed = deskew(cv, tilted);
    const redo = { tilted: lineAngle(tilted), fixed: fixed && lineAngle(fixed) };
    [mat, R, tilted, fixed].forEach((x) => x?.delete());
    // 오너 스크린샷에서 읽은 종이 모서리(1440×1920 프레임 기준으로 환산)
    const owner = [[213, 398], [698, 405], [790, 1112], [187, 1118]].map(([x, y]) => ({ x: x / 0.641, y: (y - 229) / 0.641 }));
    return {
      w: out.width, h: out.height, quad: found.quad, truth, after, redo,
      owner: snapPaper(pageAspect(owner, 1440, 1920)), ownerTilted: tooTilted(owner),
      sceneTilted: tooTilted(truth),
    };
  }, [W, H, F, drawScene.toString()] as const);
  console.log(JSON.stringify(r));
  const err = Math.max(...r.quad.map((p: { x: number; y: number }, i: number) => Math.hypot(p.x - r.truth[i].x, p.y - r.truth[i].y)));
  expect(err, '모서리 오차(px)').toBeLessThan(0.006 * H);
  expect(Math.abs(r.w / r.h / A4 - 1), '결과 비율').toBeLessThan(0.01);
  expect(r.after.n, '글줄 수').toBeGreaterThan(10);
  expect(Math.abs(r.after.deg), '결과 글줄 기울기').toBeLessThan(0.5);
  expect(Math.abs(r.redo.tilted.deg)).toBeGreaterThan(1.5);
  expect(Math.abs(r.redo.fixed!.deg), '2° 돌린 것을 바로잡은 뒤').toBeLessThan(0.5);
  expect(Math.abs(r.owner / A4 - 1), '오너 사진 모서리의 비율').toBeLessThan(0.01);
  expect(r.ownerTilted && r.sceneTilted, '비스듬함 안내').toBe(true);
});
