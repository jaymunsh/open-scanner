import { expect, test, type Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { addPhoto, DEV, expectPages, openSpace, PREVIEW, saveDoc } from './helpers';

// 새 버전 알림(빌드본의 서비스 워커), 새로 바뀐 점, 옮기기에서 새 공간 만들기.
test.describe.configure({ timeout: 120_000 });

/**
 * 빌드본을 열고 서비스 워커가 화면을 맡은 뒤(이미 설치된 앱을 다시 연 상태), 빌드본의 sw.js를 바꿔 새 버전이 '대기'하게 만든다.
 * (Playwright 경로 가로채기는 서비스 워커 스크립트 요청에 닿지 않아 파일을 직접 바꾸고, 테스트가 끝나면 되돌린다)
 */
const SW = 'dist/sw.js';
let original: string | null = null;
test.afterEach(() => { if (original !== null) writeFileSync(SW, original); original = null; });
async function newVersionWaiting(page: Page) {
  await page.goto(PREVIEW);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  original ??= readFileSync(SW, 'utf8');
  writeFileSync(SW, `${original}\n// 새 버전 ${Date.now()}`);
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r!.update()));
  await page.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => !!r?.waiting));
}
const bar = (page: Page) => page.getByRole('alert').filter({ hasText: '새 버전이 있어요' });

test('새 버전: 쉬는 화면에서 알리고, 업데이트를 눌러야만 바꿔 새로 고친다', async ({ page }) => {
  await newVersionWaiting(page);
  await expect(bar(page)).toBeVisible();
  await page.waitForTimeout(1000);
  await page.evaluate(() => { (window as unknown as { __old: boolean }).__old = true; });
  expect(await page.evaluate(() => !!(window as unknown as { __old?: boolean }).__old)).toBe(true); // 저절로 새로 고치지 않았다
  await Promise.all([page.waitForEvent('load'), bar(page).getByRole('button', { name: '업데이트' }).click()]);
  expect(await page.evaluate(() => !!(window as unknown as { __old?: boolean }).__old)).toBe(false);
  await expect(bar(page)).toHaveCount(0);
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => !r?.waiting))).toBe(true);
});

test('새 버전: 찍던 쪽이 있거나 검토·편집 중에는 알리지 않고, 보관함에서 알린다. 닫으면 이번 버전 동안 다시 안 뜬다', async ({ page }) => {
  await page.goto(PREVIEW);
  await addPhoto(page);
  await expectPages(page, 1);
  await newVersionWaiting(page);
  await expect(page.locator('.stack')).toHaveAttribute('data-count', '1');
  await page.waitForTimeout(1000);
  await expect(bar(page)).toHaveCount(0); // 찍던 쪽이 있는 촬영 화면
  await page.locator('.stack').click();
  await expect(page.locator('.page-view')).toBeVisible();
  await page.waitForTimeout(500);
  await expect(bar(page)).toHaveCount(0); // 검토 화면
  await page.locator('.page-view').getByRole('button', { name: '자르기' }).click();
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeVisible({ timeout: 20_000 });
  await expect(bar(page)).toHaveCount(0); // 모서리 맞추기
  await page.getByRole('dialog', { name: '모서리 맞추기' }).getByRole('button', { name: '취소' }).click();
  await page.locator('.page-view').getByRole('button', { name: '닫기' }).click();
  await page.locator('.dock').getByRole('button', { name: '보관함' }).click();
  await expect(bar(page)).toBeVisible(); // 보관함은 쉬는 화면
  await bar(page).getByRole('button', { name: '새 버전 알림 닫기' }).click();
  await expect(bar(page)).toHaveCount(0);
  await page.getByRole('dialog', { name: '보관함' }).getByRole('button', { name: '닫기' }).click();
  await page.getByRole('button', { name: '보관함' }).click();
  await page.waitForTimeout(500);
  await expect(bar(page)).toHaveCount(0);
});

test('PC 받기 페이지는 새 버전 알림을 띄우지 않는다', async ({ page }) => {
  await newVersionWaiting(page);
  await page.goto(`${PREVIEW}/receive`);
  await expect(page.locator('.receive-status')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1000);
  await expect(bar(page)).toHaveCount(0);
});

test('새로 바뀐 점: 업데이트 뒤 처음 한 번만 보이고, 처음 설치한 사람에게는 안 보인다. 설정에서 다시 본다', async ({ browser }) => {
  // 쓰던 사람(안내는 봤고 바뀐 점은 아직 안 봄)
  const used = await browser.newContext({ storageState: { cookies: [], origins: [{ origin: DEV, localStorage: [{ name: 'os-onboarded', value: '1' }] }] } });
  const p = await used.newPage();
  await p.goto(DEV);
  const sheet = p.getByRole('dialog', { name: '새로 바뀐 점' });
  await expect(sheet).toContainText('사진을 골라');
  await expect(sheet).toContainText('하나로 합칠');
  await expect(sheet).toContainText('PC 받기 주소');
  await sheet.getByRole('button', { name: '확인' }).click();
  await p.reload();
  await expect(p.locator('.dock')).toBeVisible();
  await p.waitForTimeout(800);
  await expect(sheet).toHaveCount(0);
  await p.getByRole('button', { name: '설정' }).click();
  await p.getByRole('button', { name: /새로 바뀐 점/ }).click();
  await expect(sheet).toContainText('사진을 골라');
  await used.close();

  // 처음 설치: 안내만 보이고, 다음에 열어도 바뀐 점은 안 뜬다
  const fresh = await browser.newContext({ storageState: undefined });
  const q = await fresh.newPage();
  await q.goto(DEV);
  await q.getByRole('dialog', { name: '처음 쓰는 방법' }).getByRole('button', { name: '건너뛰기' }).click();
  await q.waitForTimeout(500);
  await expect(q.getByRole('dialog', { name: '새로 바뀐 점' })).toHaveCount(0);
  await q.reload();
  await q.waitForTimeout(800);
  await expect(q.getByRole('dialog', { name: '새로 바뀐 점' })).toHaveCount(0);
  await fresh.close();
});

test('옮기기에서 새 공간을 만들어 바로 옮긴다 (보관함 문서·문서 안 사진). 새 공간 시트를 취소하면 고르기로 돌아간다', async ({ page }) => {
  await page.goto(DEV);
  await addPhoto(page);
  await saveDoc(page, '영수증 묶음');
  await addPhoto(page);
  await addPhoto(page);
  await saveDoc(page, '계약서');

  // 보관함: 공간이 하나뿐이어도 옮기기가 켜져 있다
  const lib = await openSpace(page, '기본');
  await lib.getByRole('button', { name: '선택' }).click();
  await lib.getByRole('checkbox', { name: '영수증 묶음 고르기' }).check();
  await lib.getByRole('button', { name: '고른 1개 옮기기' }).click();
  await page.getByRole('dialog', { name: '어디로 옮길까요?' }).getByRole('button', { name: /새 작업 공간/ }).click();
  const form = page.getByRole('dialog', { name: '새 작업 공간' });
  await form.getByRole('button', { name: '취소' }).click();
  await expect(page.getByRole('dialog', { name: '어디로 옮길까요?' })).toBeVisible(); // 취소하면 고르기로
  await page.getByRole('dialog', { name: '어디로 옮길까요?' }).getByRole('button', { name: /새 작업 공간/ }).click();
  await form.getByLabel('공간 이름').fill('영수증');
  await form.getByRole('button', { name: '만들기' }).click();
  await expect(page.getByRole('status').filter({ hasText: '‘영수증 묶음’을(를) ‘영수증’(으)로 옮겼어요' })).toBeVisible();
  await expect(lib.locator('.doc-card')).toHaveCount(1);

  // 문서 안 사진: 옮기기 → 새 작업 공간 → 만들자마자 그 공간의 새 문서로
  await lib.getByRole('button', { name: '계약서 열기' }).click();
  await page.locator('.page-view').getByRole('button', { name: '선택' }).click();
  const pick = page.getByRole('dialog', { name: '사진 고르기' });
  await pick.getByRole('button', { name: '2쪽', exact: true }).click();
  await pick.getByRole('button', { name: '고른 1장 옮기기' }).click();
  await page.getByRole('dialog', { name: /어디로 옮길까요/ }).getByRole('button', { name: /새 작업 공간/ }).click();
  await form.getByLabel('공간 이름').fill('보관용');
  await form.getByRole('button', { name: '만들기' }).click();
  await expect(page.getByRole('status').filter({ hasText: '1쪽을 ‘보관용’ 새 문서로 옮겼어요' })).toBeVisible();
  await expect(page.locator('.page-view .header-title')).toHaveText(/\/ 1/);
  // 되돌리기는 기존과 같다
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(page.locator('.page-view .header-title')).toHaveText(/\/ 2/);
  await page.locator('.page-view').getByRole('button', { name: '닫기' }).click();
  await page.getByRole('dialog', { name: '보관함' }).locator('.back').click();
  await expect(page.getByRole('button', { name: /^보관용 공간 열기, 문서 0개/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^영수증 공간 열기, 문서 1개/ })).toBeVisible();
});

// 화면 기록: SCREENS=1 npx playwright test tests/update.spec.ts -g 스크린샷
test('스크린샷: 새로 바뀐 점, 새 버전 알림 (iPhone 크기)', async ({ browser }) => {
  test.skip(!process.env.SCREENS, 'SCREENS=1일 때만');
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    storageState: { cookies: [], origins: [{ origin: PREVIEW, localStorage: [{ name: 'os-onboarded', value: '1' }] }] },
  });
  const page = await ctx.newPage();
  await page.goto(PREVIEW);
  const sheet = page.getByRole('dialog', { name: '새로 바뀐 점' });
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(450);
  await page.screenshot({ path: 'docs/ui-screens/32-changes.png' });
  await sheet.getByRole('button', { name: '확인' }).click();
  await newVersionWaiting(page);
  await page.locator('.dock').getByRole('button', { name: '보관함' }).click();
  await expect(bar(page)).toBeVisible();
  await page.waitForTimeout(450);
  await page.screenshot({ path: 'docs/ui-screens/31-update.png' });
  await ctx.close();
});
