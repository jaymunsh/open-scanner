import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { addPhoto, DEV, expectPages, fixture, inspectPage, newSpace, openPage, openSpace, saveDoc } from './helpers';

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

test('보관함: 공간 안에서 길게 눌러 고르기·삭제, 빈 화면에서 바로 찍으러 가기', async ({ page }) => {
  await page.goto(DEV);
  for (const name of ['영수증', '메모']) {
    await addPhoto(page);
    await saveDoc(page, name);
  }
  const lib = await openSpace(page, '기본');
  const cards = lib.locator('.doc-card');
  await expect(cards).toHaveCount(2);

  // 길게 누르면 고르기 모드. 아래 도구(보내기·옮기기·삭제)는 고르는 동안에만 나온다
  await expect(lib.getByRole('button', { name: /삭제$/ })).toHaveCount(0);
  const thumb = (await cards.nth(1).locator('.doc-thumb').boundingBox())!;
  await page.mouse.move(thumb.x + 40, thumb.y + 40);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(lib.getByRole('button', { name: '고른 1개 내보내기' })).toBeEnabled();
  await expect(lib.getByRole('button', { name: '고른 1개 옮기기' })).toBeEnabled(); // 공간이 하나뿐이어도 옮기기에서 새 공간을 만들 수 있다
  await lib.getByRole('button', { name: '고른 1개 삭제' }).click();
  const confirm = page.getByRole('dialog', { name: '문서 지우기' });
  await expect(confirm).toContainText('‘영수증’을(를) 지울까요?');
  await confirm.getByRole('button', { name: '취소' }).click(); // 취소하면 그대로
  await expect(cards).toHaveCount(2);
  await lib.getByRole('button', { name: '고른 1개 삭제' }).click();
  await confirm.getByRole('button', { name: '지우기' }).click();
  await expect(cards).toHaveCount(1);
  await expect(lib.getByRole('status')).toContainText('‘영수증’을(를) 지웠어요');

  await lib.getByRole('button', { name: '메모 더 보기' }).click();
  await page.getByRole('dialog', { name: '문서' }).getByRole('button', { name: '삭제', exact: true }).click();
  await confirm.getByRole('button', { name: '지우기' }).click();
  await expect(lib.locator('.doc-empty')).toContainText('이 공간은 아직 비어 있어요');
  await lib.getByRole('button', { name: '이 공간에 찍기' }).click();
  await expect(lib).toHaveCount(0);
  await expect(page.getByRole('button', { name: '촬영' })).toBeEnabled();

  // 문서가 하나도 없으면 보관함 첫 화면이 찍는 법을 알려 준다
  await page.getByRole('button', { name: '보관함' }).click();
  await expect(lib.locator('.doc-empty')).toContainText('아직 스캔이 없어요');
});

test('검토 화면: 쪽을 지우면 바로 되돌릴 수 있고, 지금 필터가 표시된다', async ({ page }) => {
  await page.goto(DEV);
  await addPhoto(page);
  await addPhoto(page);
  await openPage(page, 0);
  await page.getByRole('button', { name: '삭제' }).click();
  await expectPages(page, 1);
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expectPages(page, 2);
  await expect(page.locator('.page-view .header-title')).toHaveText('1 / 2'); // 지운 자리로 돌아온다
  await page.reload();
  await expectPages(page, 2);
  await openPage(page, 0);
  await page.getByRole('button', { name: '필터' }).click();
  await expect(page.getByRole('radio', { name: '선명' })).toHaveAttribute('aria-checked', 'true');
});

// 작은 iPhone(375×667)이나 Safari 주소창이 있는 화면처럼 세로가 짧을 때
test('짧은 화면: 카메라 영상과 인식 사각형이 같은 자리에 있고, 검토 화면의 사진이 아래 도구를 덮지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto(DEV);
  await expect(page.getByRole('button', { name: '촬영' })).toBeEnabled();
  const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
  const [viewer, video] = [await box('.viewer'), await box('.viewer video')];
  expect(video.height).toBeLessThanOrEqual(viewer.height + 0.5);
  expect(video.y).toBeGreaterThanOrEqual(viewer.y - 0.5);

  await addPhoto(page);
  await openPage(page, 0);
  const [img, strip] = [await box('.page-view .page-img'), await box('.review-strip')];
  expect(img.y + img.height).toBeLessThanOrEqual(strip.y + 0.5);
  await page.getByRole('button', { name: '필터' }).click();
  const panel = await box('.tool-panel');
  expect(img.y + img.height).toBeLessThanOrEqual(panel.y + 0.5);
  // 화면 밖으로 밀려 가로로 스크롤되는 것이 없다
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('흔들린 사진: 모서리 맞추기 화면 위 배너로 알리고, 다시 찍기로 닫는다', async ({ page }) => {
  // 카메라 대신 흐리게 그린 문서 사진을 비춘다
  await page.addInitScript(() => {
    MediaDevices.prototype.getUserMedia = async () => {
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
  test.setTimeout(240_000);
  const dir = 'docs/ui-screens';
  mkdirSync(dir, { recursive: true });
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera'], storageState: undefined,
  });
  // 가상 카메라 대신 종이 사진을 비추는 스트림
  await ctx.addInitScript(() => {
    MediaDevices.prototype.getUserMedia = async () => {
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
  const shot = async (name: string) => { await page.waitForTimeout(450); await page.screenshot({ path: `${dir}/${name}.png` }); };
  const B = (name: string | RegExp, exact = false) => page.getByRole('button', { name, exact });
  await page.goto(DEV);
  await expect(page.getByRole('dialog', { name: '처음 쓰는 방법' })).toBeVisible();
  await shot('01-onboarding');
  await B('건너뛰기').click();
  await expect(page.locator('.live-quad polygon')).toBeVisible({ timeout: 30_000 });
  await B('자동', true).click();
  await shot('02-camera');
  await B('자동', true).click(); // 다시 끈다 (켜 두면 아래 화면을 찍는 사이 저절로 찍힌다)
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
  // 작은 iPhone(375×667): 영상이 영역 안에 들어오고 사각형이 종이에 붙는다
  await page.setViewportSize({ width: 375, height: 667 });
  await shot('02c-camera-375x667');
  await page.setViewportSize({ width: 390, height: 844 });

  // 작업 공간 고르기 → 새 공간
  await page.locator('.space-chip').click();
  await shot('11-space-picker');
  await B(/새 작업 공간/).click();
  await page.getByLabel('공간 이름').fill('영수증');
  await page.getByRole('radio', { name: '색 3' }).click();
  await page.locator('.defaults summary').click();
  await shot('12-space-new');
  await B('만들기').click();
  await page.waitForTimeout(2600); // 알림이 사라진 뒤

  await B('촬영').click();
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeVisible({ timeout: 20_000 });
  await shot('03-corners');
  await B('확인').click();
  await addPhoto(page);
  await addPhoto(page);
  await expectPages(page, 3, 20_000);
  await page.waitForTimeout(2600); // 알림이 사라진 뒤
  await shot('04-camera-with-pages');
  await openPage(page, 1);
  await shot('05-review');
  // 썸네일을 길게 눌러 끄는 중 (제자리에 놓아 순서는 그대로 둔다)
  const t0 = (await page.locator('.review-strip .thumb').nth(0).boundingBox())!, t2 = (await page.locator('.review-strip .thumb').nth(2).boundingBox())!;
  await page.mouse.move(t0.x + t0.width / 2, t0.y + t0.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.move(t2.x + t2.width / 2 + 10, t0.y + t0.height / 2 - 4, { steps: 6 });
  await shot('05c-review-drag');
  await page.mouse.move(t0.x + t0.width / 2, t0.y + t0.height / 2, { steps: 6 });
  await page.mouse.up();
  await B('필터').click();
  await shot('06-review-filter');
  await B('필터').click();
  await B('삭제').click();
  await shot('05b-review-undo');
  await B('되돌리기').click();
  await page.locator('.review-strip').evaluate((e) => e.scrollTo(9999, 0));
  await B('모두 버리기').click();
  await shot('20-discard-all');
  await page.getByRole('dialog', { name: '모두 버리기' }).getByRole('button', { name: '취소' }).click();
  await page.locator('.page-view').getByRole('button', { name: 'PDF 저장' }).click();
  const saved = page.getByRole('dialog', { name: 'PDF 준비됨' });
  await expect(saved).toBeVisible({ timeout: 20_000 });
  await saved.getByLabel('PDF 이름').fill('12월 점심 영수증');
  await saved.getByLabel('PDF 이름').blur();
  await shot('07-export');
  await saved.getByRole('radio', { name: '사진(JPEG)' }).click();
  await saved.getByRole('radio', { name: '보통' }).click();
  await expect(saved.getByText(/^사진 3개/)).toBeVisible({ timeout: 20_000 });
  await shot('24-export-photo');
  await saved.getByRole('radio', { name: 'PDF' }).click();
  await saved.getByRole('button', { name: '닫기' }).click();

  // 다른 공간에도 문서를 몇 개
  await page.locator('.space-chip').click();
  await B(/^기본/).click();
  for (const name of ['임대차 계약서', '회의 메모']) { await addPhoto(page); await saveDoc(page, name); }
  await (await newSpace(page, '공부 자료')).getByRole('button', { name: '만들기' }).click();
  await addPhoto(page);
  await saveDoc(page, '3장 요약');

  await B('보관함').click();
  await shot('08-library');
  await page.getByLabel('보관함 검색').fill('계약');
  await shot('08b-library-search');
  await page.getByLabel('보관함 검색').fill('');
  await B(/^기본 공간 열기/).click();
  await shot('13-library-space');
  await B('공간 설정').click();
  await shot('14-space-settings');
  await page.getByRole('dialog', { name: '작업 공간 설정' }).getByRole('button', { name: '취소' }).click();
  await B('임대차 계약서 더 보기').click();
  await shot('15-doc-sheet');
  await B(/원본 사진 지워 용량 줄이기/).click();
  await shot('21-doc-strip-originals');
  await page.getByRole('dialog', { name: '원본 사진 지우기' }).getByRole('button', { name: '취소' }).click();
  await B('다른 공간으로 옮기기').click();
  await shot('16-move');
  await page.getByRole('dialog', { name: '어디로 옮길까요?' }).getByRole('button', { name: '닫기' }).click();
  await B('선택').click();
  await page.locator('.doc-check').first().check();
  await shot('09-library-select');
  await page.locator('.doc-check').nth(1).check();
  await B('고른 2개 합치기').click();
  await shot('29-merge');
  await page.getByRole('dialog', { name: '문서 합치기' }).getByRole('button', { name: '취소' }).click();
  await B('완료').click();
  await page.locator('.library .back').click();
  await B(/^영수증 공간 열기/).click();
  await B('공간 설정').click();
  await B('이 공간 지우기').click();
  await shot('19-space-delete');
  await page.getByRole('dialog', { name: '작업 공간 지우기' }).getByRole('button', { name: '취소' }).click();
  await page.getByRole('dialog', { name: '작업 공간 설정' }).getByRole('button', { name: '취소' }).click();

  // 저장한 문서를 다시 열어 고치기 → 쪽 추가
  await B('12월 점심 영수증 열기').click();
  await expect(page.locator('.page-view')).toBeVisible();
  await shot('17-doc-reopen');
  await page.locator('.page-view').getByRole('button', { name: '선택' }).click();
  const pick = page.getByRole('dialog', { name: '사진 고르기' });
  await pick.getByRole('button', { name: '1쪽', exact: true }).click();
  await pick.getByRole('button', { name: '3쪽', exact: true }).click();
  await shot('27-pick-pages');
  await pick.getByRole('button', { name: '고른 2장 옮기기' }).click();
  await shot('28-pick-move');
  await page.getByRole('dialog', { name: /어디로 옮길까요/ }).getByRole('button', { name: '닫기' }).click();
  await pick.getByRole('button', { name: '취소' }).click();
  await B('쪽 추가').click();
  await page.waitForTimeout(2600);
  await shot('18-doc-add-pages');
  await B('설정').click();
  await expect(page.getByRole('region', { name: '저장 공간' })).toContainText('쓰는 중');
  await shot('22-settings-storage');
  await page.getByRole('region', { name: '기본 내보내기' }).evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await shot('25-settings-export-backup');
  await page.getByRole('region', { name: 'PC로 받기' }).evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await shot('30-settings-receive');
  await B(/보관함 백업 만들기/).click();
  await expect(page.getByRole('radio', { name: '원본 포함' })).toContainText('MB');
  await shot('26-backup');
  await ctx.close();

  // 예전 버전에서 만든 PDF: 쪽을 고칠 수 없다고 알린다
  const old = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await old.addInitScript(() => (localStorage.setItem('os-onboarded', '1'), localStorage.setItem('os-seen-changes', '9999')));
  const p3 = await old.newPage();
  await p3.route('**/__blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await p3.goto(`${DEV}/__blank`);
  await p3.evaluate(async () => {
    const jpg = await (await fetch('/docs/ui-screens/05-review.png')).blob();
    const db = await new Promise<IDBDatabase>((res) => {
      const r = indexedDB.open('open-scanner', 2);
      r.onupgradeneeded = () => { for (const n of ['pages', 'docs']) r.result.createObjectStore(n, { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result);
    });
    const tx = db.transaction('docs', 'readwrite');
    tx.objectStore('docs').put({ id: 'old', name: '작년 계약서', createdAt: Date.now() - 400 * 864e5, pages: 3, size: 2.1e6, blob: new Blob(['%PDF-1.4']), thumb: jpg });
    await new Promise((res) => { tx.oncomplete = res; });
    db.close();
  });
  await p3.goto(DEV);
  await p3.getByRole('button', { name: '보관함' }).click();
  await p3.getByRole('button', { name: /^기본 공간 열기/ }).click();
  await p3.locator('.doc-thumb').click();
  await p3.waitForTimeout(450);
  await p3.screenshot({ path: `${dir}/23-old-pdf.png` });
  await old.close();

  const empty = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await empty.addInitScript(() => (localStorage.setItem('os-onboarded', '1'), localStorage.setItem('os-seen-changes', '9999')));
  const p2 = await empty.newPage();
  await p2.goto(DEV);
  await p2.getByRole('button', { name: '보관함' }).click();
  await p2.waitForTimeout(400);
  await p2.screenshot({ path: `${dir}/10-library-empty.png` });
  await empty.close();
});
