import { expect, test, type Page } from '@playwright/test';

const DEV = 'http://127.0.0.1:5195';
const PREVIEW = 'http://127.0.0.1:5196';
const fixture = 'tests/fixtures/document.jpg'; // 카메라로 찍은 듯한 A4, 왼쪽에 그림자
const A4 = 210 / 297;

/** 페이지 보기 이미지의 크기와, 왼쪽(그림자)·오른쪽 여백 밝기 */
async function inspectPage(page: Page) {
  return page.locator('.page-view img').evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0);
    const mean = (fx: number) => {
      const d = g.getImageData(Math.round(c.width * fx), Math.round(c.height * 0.5), Math.round(c.width * 0.03), 40).data;
      let s = 0;
      for (let i = 0; i < d.length; i += 4) s += (d[i] + d[i + 1] + d[i + 2]) / 3;
      return s / (d.length / 4);
    };
    // 글줄이 있는 가운데에서 거의 검정이거나 거의 흰색인 픽셀 비율 (흑백이면 1에 가깝다)
    const d = g.getImageData(Math.round(c.width * 0.3), Math.round(c.height * 0.4), 100, 100).data;
    let pure = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 30 || d[i] > 225) pure++;
    return { w: c.width, h: c.height, left: mean(0.02), right: mean(0.95), pure: pure / (d.length / 4) };
  });
}

test('촬영 → 모서리 맞추기 → 썸네일, 새로고침 후에도 남고 삭제된다', async ({ page }) => {
  await page.goto(DEV);
  const thumbs = page.locator('.thumb');
  await expect(page.getByRole('button', { name: '촬영' })).toBeEnabled();
  await page.getByRole('button', { name: '촬영' }).click();
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeVisible();
  await expect(page.getByRole('radio', { name: '선명' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: '확인' }).click();
  await expect(thumbs).toHaveCount(1);
  await page.reload();
  await expect(thumbs).toHaveCount(1);
  await thumbs.first().click();
  await page.getByRole('button', { name: '삭제' }).click();
  await expect(thumbs).toHaveCount(0);
});

test('사진 → 문서를 찾아 A4 비율로 펴고, 선명 필터가 그림자를 지운다', async ({ page }) => {
  await page.goto(DEV);
  await page.locator('input[type=file]').setInputFiles(fixture);
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '확인' }).click();
  await page.locator('.thumb').first().click();
  const sharp = await inspectPage(page);
  console.log('선명', sharp);
  expect(Math.abs(sharp.w / sharp.h - A4)).toBeLessThan(0.02);
  expect(Math.min(sharp.left, sharp.right)).toBeGreaterThan(225);
  expect(Math.abs(sharp.left - sharp.right)).toBeLessThan(15);

  // 다시 보정: 원본 필터면 그림자가 그대로 남아야 한다 (원본·설정이 보관됐는지)
  await page.getByRole('button', { name: '모서리·필터 다시' }).click();
  await page.getByRole('radio', { name: '원본' }).click();
  await page.getByRole('button', { name: '확인' }).click();
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeHidden();
  const original = await inspectPage(page);
  console.log('원본', original);
  expect(original.right - original.left).toBeGreaterThan(40);

  await page.getByRole('button', { name: '모서리·필터 다시' }).click();
  await page.getByRole('radio', { name: '흑백' }).click();
  await page.getByRole('button', { name: '확인' }).click();
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeHidden();
  const bw = await inspectPage(page);
  console.log('흑백', bw);
  expect(bw.pure).toBeGreaterThan(0.97); // JPEG 압축으로 경계에 중간 밝기가 조금 생긴다
  expect(sharp.pure).toBeLessThan(bw.pure);
});

test('모서리를 끌면 사각형이 따라 움직인다', async ({ page }) => {
  await page.goto(DEV);
  await page.locator('input[type=file]').setInputFiles(fixture);
  const polygon = page.locator('.editor polygon');
  await expect(polygon).toBeVisible({ timeout: 20_000 });
  const before = await polygon.getAttribute('points');
  const box = (await page.locator('.handle[data-corner="0"] circle').last().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 60, { steps: 5 });
  await expect(page.locator('.loupe')).toBeVisible();
  await page.mouse.up();
  expect(await polygon.getAttribute('points')).not.toBe(before);
});

test('실험 페이지: OpenCV가 샘플 문서의 네 모서리를 찾는다', async ({ page }) => {
  await page.goto(`${DEV}/lab.html`);
  await page.locator('#pick').setInputFiles(fixture);
  const out = page.locator('#cvOut');
  await expect(out).toContainText('원근 보정', { timeout: 30_000 });
  const text = await out.textContent();
  console.log(text);
  const pts = [...text!.matchAll(/\((\d+),(\d+)\)/g)].map((m) => [+m[1], +m[2]]);
  const truth = [[1199, 1087], [2564, 1178], [2334, 3338], [445, 2899]];
  expect(pts).toHaveLength(4);
  pts.forEach(([x, y], i) => {
    expect(Math.abs(x - truth[i][0])).toBeLessThan(60);
    expect(Math.abs(y - truth[i][1])).toBeLessThan(60);
  });
  const [, w, h] = text!.match(/→ (\d+)×(\d+)\)/)!.map(Number);
  expect(Math.abs(w / h - A4)).toBeLessThan(0.02);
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
