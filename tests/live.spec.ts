import { expect, test } from '@playwright/test';
import { A4, DEV, inspectPage } from './helpers';

// 문서를 비추는 가상 카메라
test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=tests/fixtures/document.mjpeg'] },
});

test('실시간 사각형이 뜨고, 자동 촬영은 한 번만 찍는다', async ({ page }) => {
  await page.goto(DEV);
  await expect(page.locator('.live-quad polygon')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '자동' }).click();
  await expect(page.locator('.thumb')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('.auto-hint')).toContainText('다음 장');
  await page.waitForTimeout(2500); // 같은 종이를 다시 찍지 않는다
  await expect(page.locator('.thumb')).toHaveCount(1);
  await page.locator('.thumb').first().click();
  const p = await inspectPage(page);
  expect(Math.abs(p.w / p.h - A4)).toBeLessThan(0.03);
});

test('실시간 인식은 AI로 하고, AI 모델을 못 받으면 OpenCV로 대신하며 이유를 보여 준다', async ({ page }) => {
  await page.goto(DEV);
  await expect(page.locator('.detect-status')).toHaveText('인식 중(AI)', { timeout: 30_000 });
  await expect(page.locator('.live-quad polygon')).toBeVisible();
  await page.route('**/models/*.onnx', (r) => r.fulfill({ status: 404, body: '' }));
  await page.reload();
  await expect(page.locator('.detect-status')).toContainText('AI 대신 OpenCV(AI 모델 받기 실패(HTTP 404))', { timeout: 30_000 });
  await expect(page.locator('.live-quad polygon')).toBeVisible();
});

test('겹쳐 찍기를 켜고 찍으면 여러 장을 겹친다', async ({ page }) => {
  await page.goto(DEV);
  await page.getByRole('button', { name: '겹쳐 찍기' }).click();
  await page.getByRole('button', { name: '촬영' }).click();
  await expect(page.locator('.toast')).toContainText(/4장 중 [2-4]장 사용/, { timeout: 15_000 });
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeVisible();
});
