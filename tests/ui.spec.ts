import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { DEV, expectPages, fixture, inspectPage, openPage } from './helpers';

test('첫 실행 안내: 3장, 건너뛰면 다시 뜨지 않는다', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: undefined });
  const page = await ctx.newPage();
  await page.goto(DEV);
  const intro = page.getByRole('dialog', { name: '처음 쓰는 방법' });
  await expect(intro).toContainText('비추면 알아서 찾아요');
  await intro.getByRole('button', { name: '다음' }).click();
  await expect(intro).toContainText('책은 두 쪽으로');
  await intro.getByRole('button', { name: '건너뛰기' }).click();
  await expect(intro).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: '촬영' })).toBeEnabled();
  await expect(intro).toHaveCount(0);
  await ctx.close();
});

test('모드: 세그먼트와 옆으로 밀기로 문서 ↔ 책', async ({ page }) => {
  await page.goto(DEV);
  const doc = page.getByRole('button', { name: '문서', exact: true }), book = page.getByRole('button', { name: '책', exact: true });
  await expect(doc).toHaveAttribute('aria-pressed', 'true');
  await book.click();
  await expect(book).toHaveAttribute('aria-pressed', 'true');
  await book.click(); // 다시 눌러도 책 그대로
  await expect(book).toHaveAttribute('aria-pressed', 'true');
  const v = (await page.locator('.viewer').boundingBox())!;
  await page.mouse.move(v.x + 80, v.y + v.height / 2);
  await page.mouse.down();
  await page.mouse.move(v.x + 260, v.y + v.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(doc).toHaveAttribute('aria-pressed', 'true');
});

test('검토 화면: 회전·필터를 바꾸고, PDF 이름을 정하면 보관함에도 그 이름', async ({ page }) => {
  await page.goto(DEV);
  await page.locator('input[type=file]').setInputFiles(fixture);
  await page.getByRole('button', { name: '확인' }).click({ timeout: 20_000 });
  await expectPages(page, 1);
  await openPage(page, 0);
  const before = await inspectPage(page);
  await page.getByRole('button', { name: '회전' }).click();
  await expect.poll(async () => (await inspectPage(page)).w).toBe(before.h);
  await page.getByRole('button', { name: '필터' }).click();
  await page.getByRole('radio', { name: '흑백' }).click();
  await expect.poll(async () => (await inspectPage(page)).pure, { timeout: 20_000 }).toBeGreaterThan(0.97);
  expect((await inspectPage(page)).w).toBe(before.h); // 필터를 바꿔도 회전은 유지

  await page.locator('.page-view').getByRole('button', { name: 'PDF 저장' }).click(); // 검토 화면 오른쪽 위
  const sheet = page.getByRole('dialog', { name: 'PDF 준비됨' });
  const name = sheet.getByLabel('PDF 이름');
  await expect(name).toHaveValue(/^scan-\d{8}-\d{6}$/);
  await name.fill('회의/자료');
  await name.press('Enter');
  await expect(name).toHaveValue('회의 자료');
  const [download] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: '기기에 저장' }).click()]);
  expect(download.suggestedFilename()).toBe('회의 자료.pdf');
  await sheet.getByRole('button', { name: '닫기' }).click();

  await page.getByRole('button', { name: '보관함' }).click();
  const lib = page.getByRole('dialog', { name: '보관함' });
  await expect(lib.locator('.doc-card')).toHaveCount(1);
  await expect(lib.locator('.doc-card img')).toBeVisible(); // 첫 쪽 썸네일
  await expect(lib.locator('.doc-card')).toContainText('회의 자료');
});

test('보관함: 검색, 길게 눌러 고르기, 빈 화면', async ({ page }) => {
  await page.goto(DEV);
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? '영수증' : undefined));
  for (let i = 0; i < 2; i++) {
    await page.locator('input[type=file]').setInputFiles(fixture);
    await page.getByRole('button', { name: '확인' }).click({ timeout: 20_000 });
    await page.getByRole('button', { name: 'PDF 저장' }).click();
    await page.getByRole('button', { name: '모두 지우고 새로 시작' }).click();
    await expect(page.getByRole('dialog', { name: 'PDF 준비됨' })).toHaveCount(0);
  }
  await page.getByRole('button', { name: '보관함' }).click();
  const lib = page.getByRole('dialog', { name: '보관함' });
  const cards = lib.locator('.doc-card');
  await expect(cards).toHaveCount(2);
  await lib.getByRole('button', { name: / 이름 바꾸기$/ }).first().click();
  await lib.getByLabel('보관함 검색').fill('영수');
  await expect(cards).toHaveCount(1);
  await lib.getByLabel('보관함 검색').fill('');

  // 길게 누르면 고르기 모드
  const thumb = (await cards.nth(1).locator('.doc-thumb').boundingBox())!;
  await page.mouse.move(thumb.x + 40, thumb.y + 40);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(lib.getByRole('button', { name: /PC로 보내기 \(1개\)/ })).toBeEnabled();
  await lib.getByRole('button', { name: /고른 1개 삭제/ }).click();
  await expect(cards).toHaveCount(1);
  await lib.getByRole('button', { name: /삭제$/ }).click();
  await expect(lib.locator('.doc-empty')).toContainText('아직 스캔이 없어요');
});

test('흔들린 사진: 모서리 맞추기 화면 위 배너로 알리고, 다시 찍기로 닫는다', async ({ page }) => {
  // 카메라 대신 흐리게 그린 문서 사진을 비춘다
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const img = new Image();
      img.src = '/tests/fixtures/document.jpg';
      await img.decode();
      const c = document.createElement('canvas'); c.width = 1512; c.height = 2016;
      const g = c.getContext('2d')!;
      const draw = () => { g.filter = 'blur(8px)'; g.drawImage(img, 0, 0, c.width, c.height); };
      draw(); setInterval(draw, 100);
      return c.captureStream(10);
    };
  });
  await page.goto(DEV);
  await page.getByRole('button', { name: '촬영' }).click();
  const editor = page.getByRole('dialog', { name: '모서리 맞추기' });
  await expect(editor.getByRole('alert')).toContainText('흔들렸어요', { timeout: 20_000 });
  await editor.getByRole('alert').getByRole('button', { name: '다시 찍기' }).click();
  await expect(editor).toHaveCount(0);
  await expectPages(page, 0);
});

// 화면 기록: SCREENS=1 npx playwright test tests/ui.spec.ts -g 스크린샷
test('스크린샷: 주요 화면 (iPhone 크기)', async ({ browser }) => {
  test.skip(!process.env.SCREENS, 'SCREENS=1일 때만');
  test.setTimeout(120_000);
  const dir = 'docs/ui-screens';
  mkdirSync(dir, { recursive: true });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera'], storageState: undefined,
  });
  // 가상 카메라 대신 종이 사진을 비추는 스트림
  await ctx.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const img = new Image();
      img.src = '/tests/fixtures/document.jpg';
      await img.decode();
      const c = document.createElement('canvas'); c.width = 1512; c.height = 2016;
      const g = c.getContext('2d')!;
      setInterval(() => g.drawImage(img, 0, 0, c.width, c.height), 100);
      g.drawImage(img, 0, 0, c.width, c.height);
      return c.captureStream(10);
    };
  });
  const page = await ctx.newPage();
  const shot = (name: string) => page.screenshot({ path: `${dir}/${name}.png` });
  await page.goto(DEV);
  await expect(page.getByRole('dialog', { name: '처음 쓰는 방법' })).toBeVisible();
  await shot('01-onboarding');
  await page.getByRole('button', { name: '건너뛰기' }).click();
  await expect(page.locator('.live-quad polygon')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '자동' }).click();
  await shot('02-camera');
  // 인식 상태와 안내 알약이 겹치지 않는다 (좁은 iPhone 375pt에서도)
  for (const width of [390, 375]) {
    await page.setViewportSize({ width, height: 812 });
    // 가장 긴 상태 문구가 떠 있는 경우를 흉내 낸다
    await page.locator('.detect-status > span').evaluate((e) => { e.removeAttribute('class'); e.textContent = '인식 중 · AI 대신 OpenCV(AI 모델 받기 실패(HTTP 404))'; });
    const [st, hint] = [await page.locator('.detect-status').boundingBox(), await page.locator('.hint').boundingBox()];
    if (st && hint) expect(st.y + st.height <= hint.y || hint.y + hint.height <= st.y, `${width}pt에서 겹침`).toBe(true);
  }
  await shot('02b-camera-375');
  await page.reload(); // 흉내 낸 글자를 지운다
  await expect(page.locator('.live-quad polygon')).toBeVisible({ timeout: 30_000 });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '자동' }).click();
  await page.getByRole('button', { name: '촬영' }).click();
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(500);
  await shot('03-corners');
  await page.getByRole('button', { name: '확인' }).click();
  await addPhoto(page);
  await addPhoto(page);
  await expectPages(page, 3, 20_000);
  await page.waitForTimeout(700);
  await shot('04-camera-with-pages');
  await openPage(page, 1);
  await page.waitForTimeout(400);
  await shot('05-review');
  await page.getByRole('button', { name: '필터' }).click();
  await shot('06-review-filter');
  await page.getByRole('button', { name: '필터' }).click();
  await page.locator('.page-view').getByRole('button', { name: 'PDF 저장' }).click();
  await expect(page.getByRole('dialog', { name: 'PDF 준비됨' })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(400);
  await shot('07-export');
  await page.getByRole('button', { name: '닫기' }).click();
  await page.getByRole('button', { name: '보관함' }).click();
  await page.waitForTimeout(400);
  await shot('08-library');
  await page.getByRole('button', { name: '선택' }).click();
  await page.locator('.doc-check').first().check();
  await shot('09-library-select');
  await ctx.close();

  const empty = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await empty.addInitScript(() => localStorage.setItem('os-onboarded', '1'));
  const p2 = await empty.newPage();
  await p2.goto(DEV);
  await p2.getByRole('button', { name: '보관함' }).click();
  await p2.screenshot({ path: `${dir}/10-library-empty.png` });
  await empty.close();
});

async function addPhoto(page: Page) {
  await page.locator('input[type=file]').setInputFiles(fixture);
  await page.getByRole('button', { name: '확인' }).click({ timeout: 20_000 });
}
