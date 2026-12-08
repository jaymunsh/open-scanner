import { expect, type Page } from '@playwright/test';

// 다른 작업 폴더와 동시에 돌릴 때는 TEST_PORT=5295 처럼 포트를 바꾼다 (빌드본은 +1)
export const PORT = Number(process.env.TEST_PORT ?? 5195);
export const DEV = `http://127.0.0.1:${PORT}`;
export const PREVIEW = `http://127.0.0.1:${PORT + 1}`;
export const fixture = 'tests/fixtures/document.jpg'; // 카메라로 찍은 듯한 A4, 왼쪽에 그림자
export const A4 = 210 / 297;

/** 페이지 보기 이미지의 크기와, 왼쪽(그림자)·오른쪽 여백 밝기 */
export async function inspectPage(page: Page) {
  return page.locator('.page-view .page-img').evaluate(async (img: HTMLImageElement) => {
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


/** 찍은 쪽수: 셔터 옆 더미의 배지 */
export const expectPages = (page: Page, n: number, timeout?: number) =>
  expect(page.locator('.stack')).toHaveAttribute('data-count', String(n), { timeout });

/** 셔터 옆 더미를 눌러 검토 화면을 열고 i번째 쪽으로 간다 */
export async function openPage(page: Page, i: number) {
  if (!(await page.locator('.page-view').count())) await page.locator('.stack').click();
  await page.locator('.page-view .thumb').nth(i).click();
  await expect(page.locator('.page-view .header-title')).toHaveText(new RegExp(`^${i + 1} /`));
}
