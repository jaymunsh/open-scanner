import { expect, test, type Page } from '@playwright/test';
import { DEV, expectPages } from './helpers';

// 연달아 찍기와 셔터 사진에서 모서리를 놓쳤을 때.
// 제보: 연달아 찍다가 2번째 장이 기본 사각형(가장자리에서 8% 안쪽)으로 떨어졌다. 흰 종이가 은색 노트북 위에 놓인 장면.
test.describe.configure({ timeout: 90_000 });

/** 가짜 카메라: 종이 사진을 비춘다. window.__blank = true면 문서가 없는 흐린 회색 화면(셔터 순간에 사진이 바뀐 경우) */
async function fakeCamera(page: Page) {
  await page.addInitScript(() => {
    MediaDevices.prototype.getUserMedia = async () => {
      const img = new Image();
      img.src = '/tests/fixtures/document.jpg';
      await img.decode();
      const c = document.createElement('canvas'); c.width = 1512; c.height = 2016;
      const g = c.getContext('2d')!;
      const w = window as unknown as { __blank?: boolean; __draw: () => void };
      w.__draw = () => {
        if (w.__blank) { g.fillStyle = '#b8b8b4'; g.fillRect(0, 0, c.width, c.height); } else g.drawImage(img, 0, 0, c.width, c.height);
      };
      setInterval(w.__draw, 50);
      w.__draw();
      return c.captureStream(20);
    };
  });
}

/** 모서리 맞추기 화면의 네 모서리(사진 좌표)와 사진 크기 */
const corners = (page: Page) => page.locator('.editor svg').evaluate((svg) => {
  const [, , w, h] = svg.getAttribute('viewBox')!.split(' ').map(Number);
  const pts = Array.from(svg.querySelectorAll('.handle[data-corner] circle:nth-child(2)')).map((c) => ({ x: Number(c.getAttribute('cx')), y: Number(c.getAttribute('cy')) }));
  return { w, h, pts };
});
/** 인식이 실패했을 때 쓰는 기본 사각형(가장자리에서 8% 안쪽)인가 */
const isDefault = ({ w, h, pts }: Awaited<ReturnType<typeof corners>>) =>
  Math.abs(pts[0].x - w * 0.08) < 2 && Math.abs(pts[0].y - h * 0.08) < 2 && Math.abs(pts[2].x - w * 0.92) < 2;
const editor = (page: Page) => page.getByRole('dialog', { name: '모서리 맞추기' });

test('연달아 찍기: 첫 장을 처리하는 중에 바로 둘째 장을 찍어도 둘째 장의 모서리가 첫 장과 같다', async ({ page }) => {
  await fakeCamera(page);
  await page.goto(DEV);
  await expect(page.locator('.live-quad polygon')).toBeVisible({ timeout: 30_000 });
  const shots: Awaited<ReturnType<typeof corners>>[] = [];
  for (let i = 0; i < 3; i++) {
    const t = Date.now();
    await page.getByRole('button', { name: '촬영' }).click();
    await expect(editor(page)).toBeVisible({ timeout: 20_000 });
    shots.push(await corners(page));
    console.log(`${i + 1}번째 장: ${Date.now() - t}ms`, JSON.stringify(shots[i].pts.map((p) => [Math.round(p.x), Math.round(p.y)])));
    await editor(page).getByRole('button', { name: '확인' }).click(); // 처리(펴기·필터·저장)를 기다리지 않고 바로 다음 장
    await expect(editor(page)).toHaveCount(0);
  }
  for (const s of shots) {
    expect(isDefault(s)).toBe(false);
    s.pts.forEach((p, k) => expect(Math.hypot(p.x - shots[0].pts[k].x, p.y - shots[0].pts[k].y)).toBeLessThan(8));
  }
  await expectPages(page, 3, 30_000);
});

test('셔터 사진에서 놓쳐도 화면에 보이던 테두리가 있으면 그 테두리를 쓰고 알린다', async ({ page }) => {
  await fakeCamera(page);
  await page.goto(DEV);
  const live = page.locator('.live-quad polygon');
  await expect(live).toBeVisible({ timeout: 30_000 });
  // 셔터 순간 사진이 바뀐다(초점·노출이 바뀌거나 손이 움직임): 사진에는 문서가 없지만 화면에는 방금까지 테두리가 있었다
  await page.evaluate(() => { const w = window as unknown as { __blank: boolean; __draw: () => void }; w.__blank = true; w.__draw(); });
  await page.waitForTimeout(120);
  await page.getByRole('button', { name: '촬영' }).click();
  await expect(editor(page)).toBeVisible({ timeout: 20_000 });
  const c = await corners(page);
  expect(isDefault(c)).toBe(false);
  // 종이(가운데 큰 사각형) 쪽: 기본 사각형보다 안쪽
  expect(c.pts[0].x).toBeGreaterThan(c.w * 0.1);
  await expect(editor(page).getByRole('status')).toContainText('화면에 보이던 테두리');
});

test('모서리를 못 찾아 기본 사각형을 쓸 때는 직접 맞추라고 알린다', async ({ page }) => {
  await page.goto(DEV);
  // 문서가 없는 회색 사진을 불러온다
  const blank = await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 900; c.height = 1200;
    const g = c.getContext('2d')!; g.fillStyle = '#b8b8b4'; g.fillRect(0, 0, 900, 1200);
    const b = await new Promise<Blob>((r) => c.toBlob((x) => r(x!), 'image/jpeg', 0.9));
    const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (const x of u) s += String.fromCharCode(x);
    return btoa(s);
  });
  await page.locator('.dock input[type=file]').setInputFiles({ name: 'blank.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(blank, 'base64') });
  await expect(editor(page)).toBeVisible({ timeout: 20_000 });
  await expect(editor(page).getByRole('status')).toContainText('자동으로 못 찾았어요');
  await expect(editor(page).getByRole('status')).toContainText('모서리를 직접 맞춰 주세요');
});
