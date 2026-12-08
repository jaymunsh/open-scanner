import { expect, test } from '@playwright/test';

const DEV = 'http://127.0.0.1:5195';
const PREVIEW = 'http://127.0.0.1:5196';
const fixture = 'tests/fixtures/document.jpg';

test('촬영·사진 불러오기 → 썸네일, 새로고침 후에도 남고 삭제된다', async ({ page }) => {
  await page.goto(DEV);
  const thumbs = page.locator('.thumb');
  await expect(page.getByRole('button', { name: '촬영' })).toBeEnabled();
  await page.getByRole('button', { name: '촬영' }).click();
  await expect(thumbs).toHaveCount(1);
  await page.locator('input[type=file]').setInputFiles(fixture);
  await expect(thumbs).toHaveCount(2);

  await page.reload();
  await expect(thumbs).toHaveCount(2);
  // 원본 해상도 그대로 저장됐는지: 불러온 사진은 3024×4032
  await thumbs.nth(1).click();
  const size = await page.locator('.page-view img').evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    return [img.naturalWidth, img.naturalHeight];
  });
  expect(size).toEqual([3024, 4032]);
  await page.getByRole('button', { name: '삭제' }).click();
  await expect(thumbs).toHaveCount(1);
});

test('실험 페이지: OpenCV가 샘플 문서의 네 모서리를 찾는다', async ({ page }) => {
  await page.goto(`${DEV}/lab.html`);
  await page.locator('#pick').setInputFiles(fixture);
  const out = page.locator('#cvOut');
  await expect(out).toContainText('원근 보정', { timeout: 30_000 });
  const text = await out.textContent();
  console.log(text);
  const pts = [...text!.matchAll(/\((\d+),(\d+)\)/g)].map((m) => [+m[1], +m[2]]);
  const truth = [[620, 780], [2480, 980], [2620, 3480], [380, 3300]];
  expect(pts).toHaveLength(4);
  pts.forEach(([x, y], i) => {
    expect(Math.abs(x - truth[i][0])).toBeLessThan(60);
    expect(Math.abs(y - truth[i][1])).toBeLessThan(60);
  });
});

test('빌드본: 서비스 워커 설치 후 오프라인에서도 열린다', async ({ page, context }) => {
  await page.goto(PREVIEW);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // 서비스 워커가 페이지를 제어하게
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.logo')).toHaveText('Open Scanner');
  await context.setOffline(false);
});
