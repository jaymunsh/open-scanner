import { expect, test, type Browser, type Page } from '@playwright/test';
import { DEV } from './helpers';

// 오너 iPhone에서 인식이 안 된 장면을 흉내 낸다: 나뭇결 바닥 위 흰 종이 묶음, 위에 튀어나온 집게.
// (실제 사진은 개인 문서라 넣지 않는다.) 세로 화면 카메라처럼 세로로 긴 프레임.
const W = 1440, H = 1920;
const PAPER = [[0.2, 0.2], [0.8, 0.18], [0.82, 0.84], [0.19, 0.86]].map(([x, y]) => ({ x: x * W, y: y * H }));

/** 브라우저 안에서 장면을 canvas에 그린다 (page.evaluate / addInitScript로 넘긴다) */
function drawScene(c: HTMLCanvasElement, paper: { x: number; y: number }[]) {
  const g = c.getContext('2d')!;
  const { width: w, height: h } = c;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#8a5a2e';
  g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 4) { // 나뭇결: 진하고 연한 물결 줄
    g.strokeStyle = `rgba(${rnd() < 0.5 ? '40,20,5' : '200,150,90'},${0.2 + rnd() * 0.5})`;
    g.lineWidth = 1 + rnd() * 3;
    g.beginPath();
    for (let x = 0; x <= w; x += 40) g.lineTo(x, y + Math.sin(x / 90 + y / 50) * 6);
    g.stroke();
  }
  g.fillStyle = '#f2f1ea';
  g.beginPath(); paper.forEach((p) => g.lineTo(p.x, p.y)); g.closePath(); g.fill();
  g.fillStyle = '#333';
  for (let i = 0; i < 30; i++) g.fillRect(w * 0.28, h * (0.27 + i * 0.018), w * (0.3 + rnd() * 0.15), 6);
  g.fillStyle = '#2f5d4a'; // 집게: 종이 윗변에 걸쳐 밖으로 튀어나온다
  g.fillRect(w * 0.6, h * 0.14, w * 0.18, h * 0.08);
  g.fillStyle = '#c9c9c9';
  g.beginPath(); g.arc(w * 0.69, h * 0.12, w * 0.04, 0, 7); g.fill();
}

async function detect(page: Page) {
  await page.goto(`${DEV}/lab.html`);
  return page.evaluate(async ([W, H, paper, draw]) => {
    const src = (f: string) => import(`/src/scan/${f}.ts`); // dev 서버의 원본 모듈
    const { loadOpenCV } = await src('opencv');
    const { detectQuad, DETECT_SIZE } = await src('detect');
    const cv = await loadOpenCV();
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    new Function('c', 'paper', `(${draw})(c, paper)`)(c, paper);
    const k = DETECT_SIZE / Math.min(W, H);
    const s = document.createElement('canvas'); s.width = Math.round(W * k); s.height = Math.round(H * k);
    s.getContext('2d')!.drawImage(c, 0, 0, s.width, s.height);
    const m = cv.matFromImageData(s.getContext('2d')!.getImageData(0, 0, s.width, s.height));
    const q = [detectQuad(cv, m, false), detectQuad(cv, m, true)];
    m.delete();
    return q.map((x: { x: number; y: number }[] | null) => x && x.map((p) => ({ x: p.x / k, y: p.y / k })));
  }, [W, H, PAPER, drawScene.toString()] as const);
}

const near = (q: { x: number; y: number }[] | null) =>
  !!q && q.every((p, i) => Math.hypot(p.x - PAPER[i].x, p.y - PAPER[i].y) < 0.03 * H);

for (const name of ['chromium', 'webkit'] as const) {
  test(`${name}: 나뭇결 바닥 + 집게 종이에서 종이 모서리를 찾는다 (문서·책 모드)`, async ({ playwright }) => {
    const b: Browser = await playwright[name].launch();
    try {
      const [strict, loose] = await detect(await b.newPage());
      expect(near(strict), JSON.stringify(strict)).toBe(true);
      expect(near(loose), JSON.stringify(loose)).toBe(true);
    } finally { await b.close(); }
  });
}

test('webkit: 세로 카메라에서 실시간 초록 사각형이 뜨고 상태·버전이 보인다', async ({ playwright }) => {
  const b = await playwright.webkit.launch();
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addInitScript(() => localStorage.setItem('os-onboarded', '1'));
    // WebKit 가상 카메라 대신 장면을 그린 canvas 스트림을 카메라로 준다
    await ctx.addInitScript(([W, H, paper, draw]) => {
      navigator.mediaDevices.getUserMedia = async () => {
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const paint = new Function('c', 'paper', `(${draw})(c, paper)`);
        paint(c, paper);
        setInterval(() => paint(c, paper), 100);
        return c.captureStream(10);
      };
    }, [W, H, PAPER, drawScene.toString()] as const);
    const page = await ctx.newPage();
    await page.goto(DEV);
    await expect(page.locator('.detect-status')).toContainText('인식', { timeout: 20_000 });
    await expect(page.locator('.live-quad polygon')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.detect-status')).toHaveText('인식 중');
    await expect(page.locator('.live-quad')).toHaveAttribute('viewBox', `0 0 ${W} ${H}`);
    await expect(page.locator('.app-version')).toHaveText(/^v\w+/);
  } finally { await b.close(); }
});

test('Worker가 안 뜨면 화면 스레드에서 인식하고 그렇다고 표시한다', async ({ page }) => {
  await page.route('**/src/scan/worker.ts*', (r) => r.abort());
  await page.goto(DEV);
  await expect(page.locator('.detect-status')).toHaveText('인식 중(화면 스레드)', { timeout: 30_000 });
  await page.getByRole('button', { name: '촬영' }).click();
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeVisible({ timeout: 20_000 });
});

test('OpenCV를 못 받으면 실패 이유를 보여 준다', async ({ page }) => {
  await page.route('**/wasm/opencv.js', (r) => r.fulfill({ status: 503, body: '' }));
  await page.goto(DEV);
  await expect(page.locator('.detect-status.error')).toContainText('인식 실패: OpenCV.js 받기 실패(HTTP 503)', { timeout: 30_000 });
});
