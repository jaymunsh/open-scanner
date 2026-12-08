import { expect, test } from '@playwright/test';
import { DEV } from './helpers';

// 펼친 책 A → 손으로 넘김 → 책 B … 를 비추는 가상 카메라
test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=tests/fixtures/book-turn.mjpeg'] },
});

test('책 자동 촬영: 책장을 넘길 때마다 두 쪽씩 찍는다', async ({ page }) => {
  await page.goto(DEV);
  await page.getByRole('button', { name: '책' }).click();
  await expect(page.locator('.live-quad .split')).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '자동' }).click();
  // 한 번 찍으면 두 쪽, 넘긴 뒤 다시 두 쪽
  await expect(page.locator('.thumb')).toHaveCount(2, { timeout: 15_000 });
  await expect(page.locator('.thumb')).toHaveCount(4, { timeout: 15_000 });
});
