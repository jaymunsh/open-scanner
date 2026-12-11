import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { addPhoto, DEV, expectPages, fixture, newSpace, openPage, openSpace, saveDoc } from './helpers';

// 작업 공간: 스캔을 "영수증", "계약서" 같은 묶음으로 나눠 담는다.
const lib = (page: Page) => page.getByRole('dialog', { name: '보관함' });
const cards = (page: Page) => lib(page).getByLabel('내 스캔').locator('li');
/** 보관함의 공간 목록에 보이는 문서 수 */
const spaceRow = (page: Page, name: string) => lib(page).getByRole('button', { name: new RegExp(`^${name} 공간 열기`) });

test('공간 만들기: 촬영 화면에서 만들어 고르면, 찍은 문서가 그 공간의 기본값으로 그 공간에 저장된다', async ({ page }) => {
  await page.goto(DEV);
  await expect(page.locator('.space-chip')).toHaveText('기본');
  const form = await newSpace(page, '영수증');
  await form.getByRole('radio', { name: '색 3' }).click();
  await form.locator('summary').click();
  // 필터 목록은 앱이 가진 필터 그대로 (회색조 포함)
  await expect(form.getByRole('radiogroup', { name: '필터' }).getByRole('radio')).toHaveText(['앱 기본', '선명', '흑백', '회색조', '원본']);
  await form.getByRole('radio', { name: '흑백' }).click();
  await form.getByRole('radio', { name: '책', exact: true }).click();
  await form.getByRole('button', { name: '만들기' }).click();
  await expect(page.locator('.space-chip')).toHaveText('영수증');
  await expect(page.getByRole('status').filter({ hasText: '이제 ‘영수증’에 저장해요' })).toBeVisible();
  // 공간에 정한 촬영 모드로 바뀐다. 손으로는 언제든 다시 바꿀 수 있다
  await expect(page.getByRole('button', { name: '책', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '문서', exact: true }).click();

  // 같은 이름으로는 또 만들 수 없다
  const dup = await newSpace(page, ' 영수증 ');
  await expect(dup.getByRole('alert')).toContainText('같은 이름');
  await expect(dup.getByRole('button', { name: '만들기' })).toBeDisabled();
  await dup.getByRole('button', { name: '취소' }).click();
  await page.getByRole('dialog', { name: '어느 작업 공간에 저장할까요?' }).getByRole('button', { name: '닫기' }).click();

  // 찍으면 공간의 기본 필터(흑백)가 골라져 있다
  await page.locator('.dock input[type=file]').setInputFiles(fixture);
  await expect(page.getByRole('radio', { name: '흑백' })).toHaveAttribute('aria-checked', 'true', { timeout: 20_000 });
  await page.getByRole('button', { name: '확인' }).click();
  await expectPages(page, 1, 20_000);

  // 저장: 이름 앞말은 공간 이름, 저장한 곳을 알려 준다. 닫으면 더미가 비어 바로 다음 문서를 찍을 수 있다
  await page.getByRole('button', { name: 'PDF 저장' }).click();
  const sheet = page.getByRole('dialog', { name: 'PDF 준비됨' });
  await expect(sheet.getByLabel('PDF 이름')).toHaveValue(/^영수증-\d{8}-\d{6}$/, { timeout: 20_000 });
  await expect(sheet).toContainText('‘영수증’ 공간에 저장했어요');
  await sheet.getByRole('button', { name: '닫기' }).click();
  await expectPages(page, 0);

  // 새로고침해도 고른 공간과 문서가 남는다
  await page.reload();
  await expect(page.locator('.space-chip')).toHaveText('영수증');
  await page.getByRole('button', { name: '보관함' }).click();
  await expect(spaceRow(page, '기본')).toContainText('문서 0개');
  await expect(spaceRow(page, '영수증')).toContainText('문서 1개 · 흑백 · 책');
  await expect(spaceRow(page, '영수증')).toContainText('지금 찍는 곳');
  await expect(lib(page).getByLabel('최근 문서').locator('li')).toHaveCount(1);
  await spaceRow(page, '영수증').click();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('영수증-');
});

test('옮기기·정렬·검색: 문서를 다른 공간으로 옮기고, 이름순으로 보고, 모든 공간에서 찾는다', async ({ page }) => {
  await page.goto(DEV);
  await addPhoto(page);
  await saveDoc(page, '나 계약');
  await addPhoto(page);
  await saveDoc(page, '가 영수증');

  // 보관함에서 공간 만들기
  await page.getByRole('button', { name: '보관함' }).click();
  await lib(page).getByRole('button', { name: /새 작업 공간/ }).click();
  await page.getByLabel('공간 이름').fill('계약서');
  await page.getByRole('button', { name: '만들기' }).click();
  await expect(lib(page).locator('.header-title')).toContainText('계약서');
  await expect(lib(page).locator('.doc-empty')).toContainText('이 공간은 아직 비어 있어요');
  await lib(page).getByRole('button', { name: '보관함', exact: true }).click(); // 공간 목록으로

  // 정렬: 최신순(나중에 만든 '가 영수증'이 먼저) ↔ 이름순
  await spaceRow(page, '기본').click();
  await expect(cards(page).first()).toContainText('가 영수증');
  await renameTo(page, '가 영수증', '하 영수증');
  await expect(cards(page).first()).toContainText('하 영수증');
  await lib(page).getByRole('radio', { name: '이름순' }).click();
  await expect(cards(page).first()).toContainText('나 계약');

  // 한 개 옮기기 (문서 시트)
  await lib(page).getByRole('button', { name: '나 계약 더 보기' }).click();
  await page.getByRole('dialog', { name: '문서' }).getByRole('button', { name: '다른 공간으로 옮기기' }).click();
  const move = page.getByRole('dialog', { name: '어디로 옮길까요?' });
  await expect(move.getByRole('button', { name: /기본/ })).toHaveCount(0); // 지금 있는 공간은 안 보인다
  await move.getByRole('button', { name: /^계약서/ }).click();
  await expect(lib(page).getByRole('status')).toContainText('‘계약서’(으)로 옮겼어요');
  await expect(cards(page)).toHaveCount(1);

  // 여러 개 골라 옮기기 (길게 눌러 고르기)
  const thumb = (await cards(page).first().locator('.doc-thumb').boundingBox())!;
  await page.mouse.move(thumb.x + 40, thumb.y + 40);
  await page.mouse.down();
  await page.waitForTimeout(600);
  await page.mouse.up();
  await expect(lib(page).locator('.header-title')).toHaveText('1개 고름');
  await lib(page).getByRole('button', { name: '고른 1개 옮기기' }).click();
  await page.getByRole('dialog', { name: '어디로 옮길까요?' }).getByRole('button', { name: /^계약서/ }).click();
  await expect(lib(page).locator('.doc-empty')).toBeVisible();

  // 새로고침 뒤에도 옮긴 곳에 있다
  await page.reload();
  await page.getByRole('button', { name: '보관함' }).click();
  await expect(spaceRow(page, '기본')).toContainText('문서 0개');
  await expect(spaceRow(page, '계약서')).toContainText('문서 2개');

  // 검색은 모든 공간에서: 어느 공간에 있는지도 보인다
  await lib(page).getByLabel('보관함 검색').fill('영수');
  const found = lib(page).getByLabel('찾은 문서').locator('li');
  await expect(found).toHaveCount(1);
  await expect(found).toContainText('하 영수증');
  await expect(found).toContainText('계약서');
  await lib(page).getByLabel('보관함 검색').fill('없는 이름');
  await expect(lib(page)).toContainText('맞는 문서가 없어요');
});

async function renameTo(page: Page, from: string, to: string) {
  await lib(page).getByRole('button', { name: `${from} 더 보기` }).click();
  const sheet = page.getByRole('dialog', { name: '문서' });
  await sheet.getByLabel('PDF 이름').fill(to);
  await sheet.getByRole('button', { name: '닫기' }).click();
}

test('다시 편집: 저장한 문서를 열어 회전·삭제(되돌리기)·쪽 추가를 하면 PDF에 반영되고, 찍던 새 문서는 그대로다', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(DEV);
  await addPhoto(page);
  await addPhoto(page);
  await saveDoc(page, '보고서');
  await addPhoto(page); // 저장하지 않고 찍던 새 문서 1쪽
  await expectPages(page, 1);

  await openSpace(page, '기본');
  await expect(cards(page)).toContainText('2쪽');
  await lib(page).getByRole('button', { name: '보고서 열기' }).click();
  const view = page.locator('.page-view');
  await expect(view.locator('.header-title')).toHaveText(/^1 \/ 2보고서$/);

  // 1쪽 회전
  const before = await view.locator('.page-img').evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth / i.naturalHeight));
  await view.getByRole('button', { name: '회전' }).click();
  await expect.poll(() => view.locator('.page-img').evaluate((i: HTMLImageElement) => i.naturalWidth / i.naturalHeight)).toBeCloseTo(1 / before, 1);

  // 2쪽 삭제 → 되돌리기
  await openPage(page, 1);
  await view.getByRole('button', { name: '삭제' }).click();
  await expect(view.locator('.header-title')).toHaveText(/^1 \/ 1/);
  // 저장한 문서의 마지막 쪽은 지울 수 없다
  await view.getByRole('button', { name: '삭제' }).click();
  await expect(page.getByRole('status').filter({ hasText: '마지막 쪽은 지울 수 없어요' })).toBeVisible();
  await expect(view.locator('.header-title')).toHaveText(/^1 \/ 1/);
  // 한 쪽 더 지웠다 되돌리려면 먼저 쪽이 있어야 한다: 카메라로 나가 한 쪽 추가
  await view.getByRole('button', { name: '쪽 추가' }).click();
  await expect(page.locator('.doc-bar')).toContainText('보고서에 쪽 추가 중');
  await expectPages(page, 1); // 지금 더미는 연 문서의 쪽
  await addPhoto(page);
  await expectPages(page, 2);
  await page.locator('.stack').click();
  await view.getByRole('button', { name: '삭제' }).click();
  await expect(view.locator('.header-title')).toHaveText(/^1 \/ 1/);
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(view.locator('.header-title')).toHaveText(/^2 \/ 2/);
  await view.getByRole('button', { name: '닫기' }).click(); // 카메라로 (문서는 열린 채)

  // 완료: 문서를 저장하고 찍던 새 문서로 돌아간다
  await page.locator('.doc-bar').getByRole('button', { name: '완료' }).click();
  await expect(page.getByRole('status').filter({ hasText: '‘보고서’ 저장했어요' })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.doc-bar')).toHaveCount(0);
  await expectPages(page, 1);

  // 보관함의 PDF에 반영됐다: 2쪽, 1쪽은 가로(돌린 쪽)
  await openSpace(page, '기본');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('2쪽');
  await lib(page).getByRole('button', { name: '보고서 더 보기' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('dialog', { name: '문서' }).getByRole('button', { name: '기기에 저장' }).click()]);
  expect(download.suggestedFilename()).toBe('보고서.pdf');
  const sizes = (await PDFDocument.load(readFileSync(await download.path()))).getPages().map((p) => p.getSize());
  expect(sizes).toHaveLength(2);
  expect(sizes[0].width).toBeGreaterThan(sizes[0].height);
  expect(sizes[1].height).toBeGreaterThan(sizes[1].width);

  // 보관함에서 열어 고치고 닫으면 보관함으로 돌아오고, 새로고침 뒤에도 남는다
  await page.getByRole('dialog', { name: '문서' }).getByRole('button', { name: /열어서 고치기/ }).click();
  await view.getByRole('button', { name: '뒤로 옮기기' }).click();
  await view.getByRole('button', { name: '닫기' }).click();
  await expect(lib(page).locator('.header-title')).toContainText('기본', { timeout: 20_000 });
  await page.reload();
  await expectPages(page, 1); // 찍던 새 문서
  await openSpace(page, '기본');
  await lib(page).getByRole('button', { name: '보고서 열기' }).click();
  await expect(view.locator('.header-title')).toHaveText(/^1 \/ 2/);
  const first = await view.locator('.page-img').evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth / i.naturalHeight));
  expect(first).toBeLessThan(1); // 순서를 바꿔 세로 쪽이 앞으로 왔다
});

test('저장 직후 "이 문서에 쪽 더 찍기": 같은 문서에 이어 붙이고 PDF가 하나만 남는다', async ({ page }) => {
  await page.goto(DEV);
  await addPhoto(page);
  await page.getByRole('button', { name: 'PDF 저장' }).click();
  const sheet = page.getByRole('dialog', { name: 'PDF 준비됨' });
  await sheet.getByRole('button', { name: /이 문서에 쪽 더 찍기/ }).click({ timeout: 20_000 });
  await expect(page.locator('.doc-bar')).toContainText('쪽 추가 중');
  await expectPages(page, 1);
  await addPhoto(page);
  await page.getByRole('button', { name: 'PDF 저장' }).click();
  await expect(sheet).toContainText('2쪽', { timeout: 20_000 });
  await sheet.getByRole('button', { name: '닫기' }).click();
  await expectPages(page, 0);
  await openSpace(page, '기본');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('2쪽');
});

test('공간 이름 바꾸기·지우기: 안의 문서를 기본 공간으로 옮기거나 같이 지운다', async ({ page }) => {
  await page.goto(DEV);
  for (const name of ['임시', '버릴 것']) {
    await (await newSpace(page, name)).getByRole('button', { name: '만들기' }).click();
    await addPhoto(page);
    await saveDoc(page, `${name} 문서`);
  }
  await page.getByRole('button', { name: '보관함' }).click();

  // 이름 바꾸기: 촬영 화면의 표시도 바뀐다
  await spaceRow(page, '버릴 것').click();
  await lib(page).getByRole('button', { name: '공간 설정' }).click();
  await page.getByLabel('공간 이름').fill('버림');
  await page.getByRole('button', { name: '저장', exact: true }).click();
  await expect(lib(page).locator('.header-title')).toContainText('버림');

  // 문서까지 지우기
  await lib(page).getByRole('button', { name: '공간 설정' }).click();
  await page.getByRole('button', { name: '이 공간 지우기' }).click();
  const del = page.getByRole('dialog', { name: '작업 공간 지우기' });
  await expect(del).toContainText('문서가 1개');
  await del.getByRole('button', { name: /문서 1개까지 모두 지우기/ }).click();
  await expect(spaceRow(page, '버림')).toHaveCount(0);
  await expect(spaceRow(page, '기본')).toContainText('문서 0개');

  // 문서는 기본 공간으로 옮기고 공간만 지우기
  await spaceRow(page, '임시').click();
  await lib(page).getByRole('button', { name: '공간 설정' }).click();
  await page.getByRole('button', { name: '이 공간 지우기' }).click();
  await del.getByRole('button', { name: /‘기본’ 공간으로 옮기기/ }).click();
  await expect(spaceRow(page, '임시')).toHaveCount(0);
  await expect(spaceRow(page, '기본')).toContainText('문서 1개');
  await spaceRow(page, '기본').click();
  await expect(cards(page)).toContainText('임시 문서');

  // 기본 공간은 지울 수 없다 (이름·색·기본값은 바꿀 수 있다)
  await lib(page).getByRole('button', { name: '공간 설정' }).click();
  await expect(page.getByRole('button', { name: '이 공간 지우기' })).toHaveCount(0);
  await page.getByRole('dialog', { name: '작업 공간 설정' }).getByRole('button', { name: '취소' }).click();

  // 고른 공간이 지워졌으면 촬영 화면은 기본 공간으로 돌아온다
  await lib(page).getByRole('button', { name: '보관함', exact: true }).click();
  await lib(page).getByRole('button', { name: '닫기' }).click();
  await expect(page.locator('.space-chip')).toHaveText('기본');
});

test('데이터 이전: 예전 버전(v2)에서 찍던 쪽과 만든 PDF가 하나도 빠지지 않고 기본 공간으로 온다', async ({ page }) => {
  // 앱 코드가 돌기 전에, 예전 버전이 쓰던 모양 그대로 DB를 만든다 (pages + docs, 공간 없음)
  await page.route('**/__blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }));
  await page.goto(`${DEV}/__blank`);
  await page.evaluate(async () => {
    const jpg = await (await fetch('/tests/fixtures/document.jpg')).blob();
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('open-scanner', 2);
      r.onupgradeneeded = () => { for (const n of ['pages', 'docs']) r.result.createObjectStore(n, { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const tx = db.transaction(['pages', 'docs'], 'readwrite');
    tx.objectStore('pages').put({ id: 'old-page-1', createdAt: 1, width: 300, height: 400, image: jpg, thumb: jpg });
    tx.objectStore('pages').put({ id: 'old-page-2', createdAt: 2, width: 300, height: 400, image: jpg, thumb: jpg });
    for (const [i, name] of ['작년 계약서', '옛 영수증'].entries()) {
      tx.objectStore('docs').put({ id: `old-doc-${i}`, name, createdAt: 1_700_000_000_000 + i, pages: 3, size: 21, blob: new Blob([`%PDF-1.4 legacy doc ${i}`], { type: 'application/pdf' }), thumb: jpg });
    }
    await new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    db.close();
  });

  await page.goto(DEV);
  await expectPages(page, 2); // 찍던 쪽은 그대로 '찍는 중'
  await page.getByRole('button', { name: '보관함' }).click();
  await expect(spaceRow(page, '기본')).toContainText('문서 2개');
  await spaceRow(page, '기본').click();
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).first()).toContainText('옛 영수증');
  await expect(cards(page).first()).toContainText('3쪽');
  await expect(cards(page).first().locator('img')).toBeVisible();

  // 저장소: 버전 4, 문서마다 기본 공간, PDF 내용 그대로
  const state = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open('open-scanner'); r.onsuccess = () => res(r.result); });
    const all = <T,>(s: string) => new Promise<T[]>((res) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result); });
    const docs = await all<{ id: string; spaceId: string; blob: Blob }>('docs');
    return {
      version: db.version,
      spaces: (await all<{ id: string; name: string }>('spaces')).map((s) => `${s.id}:${s.name}`),
      docs: await Promise.all(docs.map(async (d) => `${d.id}:${d.spaceId}:${await d.blob.text()}`)),
      pages: (await all<{ id: string }>('pages')).map((p) => p.id),
    };
  });
  expect(state.version).toBe(4);
  expect(state.spaces).toEqual(['default:기본']);
  expect(state.docs).toEqual(['old-doc-0:default:%PDF-1.4 legacy doc 0', 'old-doc-1:default:%PDF-1.4 legacy doc 1']);
  expect(state.pages).toEqual(['old-page-1', 'old-page-2']);

  // 예전 PDF는 쪽 사진이 없어 고칠 수 없다: 카드와 시트에서 분명히 알린다. 이름 바꾸기·옮기기·내보내기는 된다
  await expect(cards(page).first().locator('.doc-flag')).toHaveText('PDF만');
  await cards(page).first().locator('.doc-thumb').click();
  const sheet = page.getByRole('dialog', { name: '문서' });
  await expect(sheet.getByRole('note')).toContainText('쪽을 고칠 수 없는 문서예요');
  await expect(sheet.getByRole('button', { name: 'PDF 열어 보기' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /열어서 고치기/ })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: /원본 사진/ })).toHaveCount(0);
  const [download] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: '기기에 저장' }).click()]);
  expect(readFileSync(await download.path()).toString()).toBe('%PDF-1.4 legacy doc 1');
  await sheet.getByRole('button', { name: '닫기' }).click();

  // 찍던 쪽은 저장하면 새 방식의 문서가 되고, 예전 문서와 나란히 남는다
  await lib(page).getByRole('button', { name: '보관함', exact: true }).click();
  await lib(page).getByRole('button', { name: '닫기' }).click();
  await saveDoc(page, '이어 찍은 것');
  await openSpace(page, '기본');
  await expect(cards(page)).toHaveCount(3);
  await expect(cards(page).first()).toContainText('이어 찍은 것');
  await page.reload();
  await openSpace(page, '기본');
  await expect(cards(page)).toHaveCount(3);
  await lib(page).getByRole('button', { name: '이어 찍은 것 열기' }).click();
  await expect(page.locator('.page-view .header-title')).toHaveText(/^1 \/ 2/);
});

test('문서를 고치다 앱이 꺼져도, 다음에 켤 때 PDF가 고친 쪽과 맞춰진다', async ({ page }) => {
  await page.goto(DEV);
  await addPhoto(page);
  await saveDoc(page, '도중에 꺼짐');
  await openSpace(page, '기본');
  await lib(page).getByRole('button', { name: '도중에 꺼짐 열기' }).click();
  const img = page.locator('.page-view .page-img');
  const ratio = () => img.evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth / i.naturalHeight));
  expect(await ratio()).toBeLessThan(1);
  await page.locator('.page-view').getByRole('button', { name: '회전' }).click();
  await expect.poll(ratio).toBeGreaterThan(1);
  await page.reload(); // 닫지 않고 꺼짐: PDF는 아직 돌리기 전 그대로다

  await openSpace(page, '기본');
  await lib(page).getByRole('button', { name: '도중에 꺼짐 더 보기' }).click();
  await expect(async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('dialog', { name: '문서' }).getByRole('button', { name: '기기에 저장' }).click()]);
    const size = (await PDFDocument.load(readFileSync(await download.path()))).getPage(0).getSize();
    expect(size.width).toBeGreaterThan(size.height);
  }).toPass({ timeout: 20_000 });
});

test('새 쪽의 필터: 공간에 정한 필터 → 설정의 앱 기본 필터 → 선명 순서로 고른다', async ({ page }) => {
  await page.goto(DEV);
  const checked = async (name: string) => {
    await page.locator('.dock input[type=file]').setInputFiles(fixture);
    const editor = page.getByRole('dialog', { name: '모서리 맞추기' });
    await expect(editor.getByRole('radio', { name, exact: true })).toHaveAttribute('aria-checked', 'true', { timeout: 20_000 });
    await editor.getByRole('button', { name: '취소' }).click();
  };
  await checked('선명'); // 아무것도 정하지 않았을 때

  await page.getByRole('button', { name: '설정' }).click();
  await page.getByRole('radiogroup', { name: '기본 필터' }).getByRole('radio', { name: '회색조' }).click();
  await page.getByRole('dialog', { name: '설정' }).getByRole('button', { name: '닫기' }).click();
  await checked('회색조'); // 공간에 정한 필터가 없으면 앱 기본

  const form = await newSpace(page, '흑백 공간');
  await form.locator('summary').click();
  await form.getByRole('radio', { name: '흑백' }).click();
  await form.getByRole('button', { name: '만들기' }).click();
  await expect(page.locator('.space-chip')).toHaveText('흑백 공간');
  await checked('흑백'); // 공간에 정한 필터가 먼저

  await page.locator('.space-chip').click();
  await page.getByRole('button', { name: /^기본/ }).click();
  await expect(page.locator('.space-chip')).toHaveText('기본');
  await checked('회색조');
});

test('모두 버리기: 찍던 새 문서를 확인 뒤 통째로 버리고, 잠깐은 되돌릴 수 있다. 저장한 문서는 그대로다', async ({ page }) => {
  await page.goto(DEV);
  await addPhoto(page);
  await saveDoc(page, '남길 문서');
  await addPhoto(page);
  await addPhoto(page);
  await openPage(page, 0);
  const discard = page.getByRole('button', { name: '모두 버리기' });
  await discard.click();
  const ask = page.getByRole('dialog', { name: '모두 버리기' });
  await expect(ask).toContainText('찍은 2쪽을 모두 버릴까요?');
  await ask.getByRole('button', { name: '취소' }).click(); // 취소하면 그대로
  await expectPages(page, 2);
  await discard.click();
  await ask.getByRole('button', { name: '2쪽 버리기' }).click();
  await expectPages(page, 0);
  await expect(page.locator('.page-view')).toHaveCount(0);

  // 되돌리기: 순서 그대로 돌아오고, 새로고침해도 남아 있다
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expectPages(page, 2);
  await page.reload();
  await expectPages(page, 2);

  // 되돌리지 않으면 잠시 뒤 정말 지워진다
  await openPage(page, 1);
  await discard.click();
  await ask.getByRole('button', { name: '2쪽 버리기' }).click();
  await expect(page.getByRole('button', { name: '되돌리기' })).toHaveCount(0, { timeout: 10_000 });
  await page.reload();
  await expectPages(page, 0);
  await openSpace(page, '기본');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('남길 문서');

  // 저장한 문서를 열었을 때는 '모두 버리기'가 없다 (문서 삭제는 보관함에서)
  await lib(page).getByRole('button', { name: '남길 문서 열기' }).click();
  await expect(page.locator('.page-view')).toBeVisible();
  await expect(discard).toHaveCount(0);
});

test('저장 용량: 쓴 용량을 보여 주고, 원본 사진을 지워 줄인다. 그 뒤엔 필터를 못 바꾼다고 알린다', async ({ page }) => {
  await page.goto(DEV);
  await addPhoto(page);
  await saveDoc(page, '첫째');
  await addPhoto(page);
  await saveDoc(page, '둘째');
  const originals = () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open('open-scanner'); r.onsuccess = () => res(r.result); });
    const pages = await new Promise<{ original?: Blob; image: Blob }[]>((res) => { const r = db.transaction('pages').objectStore('pages').getAll(); r.onsuccess = () => res(r.result); });
    db.close();
    return pages.filter((p) => p.original).length;
  });
  expect(await originals()).toBe(2);

  // 문서 하나: 보관함의 문서 시트에서
  await openSpace(page, '기본');
  await lib(page).getByRole('button', { name: '첫째 더 보기' }).click();
  const sheet = page.getByRole('dialog', { name: '문서' });
  const strip = sheet.getByRole('button', { name: /원본 사진 지워 용량 줄이기/ });
  await expect(strip).toContainText(/기기에서 \d+\.\dMB 차지 · 지우면 \d+\.\dMB가 비워져요/);
  await strip.click();
  const ask = page.getByRole('dialog', { name: '원본 사진 지우기' });
  await expect(ask).toContainText('필터를 바꿀 수는 없게 돼요');
  await ask.getByRole('button', { name: '원본 사진 지우기' }).click();
  await expect(lib(page).getByRole('status')).toContainText('원본 사진을 지워');
  await expect(strip).toBeDisabled();
  await expect(strip).toContainText('원본 사진은 이미 없어요');
  await expect(sheet.getByRole('button', { name: /열어서 고치기/ })).toContainText('모서리·필터는 다시 못 맞춰요');
  expect(await originals()).toBe(1);

  // 원본을 지운 문서: 회전은 되고, 필터는 안 된다고 알린다
  await sheet.getByRole('button', { name: /열어서 고치기/ }).click();
  const view = page.locator('.page-view');
  const ratio = () => view.locator('.page-img').evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth / i.naturalHeight));
  expect(await ratio()).toBeLessThan(1);
  await view.getByRole('button', { name: '필터' }).click();
  await expect(page.getByRole('status').filter({ hasText: '촬영 원본이 없는 쪽이라 필터를 바꿀 수 없어요' })).toBeVisible();
  await expect(view.getByRole('radiogroup', { name: '필터' })).toHaveCount(0);
  await view.getByRole('button', { name: '회전' }).click();
  await expect.poll(ratio).toBeGreaterThan(1);
  await view.getByRole('button', { name: '닫기' }).click();
  await expect(lib(page).locator('.header-title')).toContainText('기본', { timeout: 20_000 });
  await lib(page).locator('.back').click();
  await lib(page).getByRole('button', { name: '닫기' }).click();

  // 전부: 설정의 저장 공간에서
  await page.getByRole('button', { name: '설정' }).click();
  const storage = page.getByRole('region', { name: '저장 공간' });
  await expect(storage).toContainText(/\d+\.\dMB 쓰는 중/);
  await expect(storage).toContainText('문서 2개 · 쪽 2장');
  await storage.getByRole('button', { name: /원본 사진 지워 비우기/ }).click();
  await ask.getByRole('button', { name: '원본 사진 지우기' }).click();
  await expect(storage.getByRole('status')).toContainText('비웠어요');
  await expect(storage.getByRole('button', { name: /원본 사진 지워 비우기/ })).toBeDisabled();
  expect(await originals()).toBe(0);
});

test('쪽을 지우고 되돌리지 않은 채 앱이 꺼져도, 다음에 켜면 지운 쪽은 되살아나지 않는다', async ({ page }) => {
  await page.goto(DEV);
  await addPhoto(page);
  await addPhoto(page);
  await addPhoto(page);
  const stored = () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((res) => { const r = indexedDB.open('open-scanner'); r.onsuccess = () => res(r.result); });
    const keys = (s: string) => new Promise<number>((res) => { const r = db.transaction(s).objectStore(s).getAllKeys(); r.onsuccess = () => res(r.result.length); });
    const out = { pages: await keys('pages'), trash: await keys('trash') };
    db.close();
    return out;
  });
  await openPage(page, 1);
  await page.getByRole('button', { name: '삭제' }).click();
  await expectPages(page, 2);
  // 지움 표시가 저장소에 먼저 남는다 (쪽 자체는 되돌릴 수 있게 아직 있다)
  await expect.poll(stored).toEqual({ pages: 3, trash: 1 });

  // 되돌리기가 떠 있는 동안 꺼졌다가 다시 켜짐: 표시된 쪽을 정리하고 2쪽만 보인다
  await page.reload();
  await expectPages(page, 2);
  await expect.poll(stored).toEqual({ pages: 2, trash: 0 });

  // 되돌리면 표시가 없어지고, 꺼졌다 켜도 그대로 있다
  await openPage(page, 0);
  await page.getByRole('button', { name: '삭제' }).click();
  await expectPages(page, 1);
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expectPages(page, 2);
  await expect.poll(stored).toEqual({ pages: 2, trash: 0 });
  await page.reload();
  await expectPages(page, 2);

  // 저장한 문서에서 지우다 꺼진 경우: 문서의 쪽수와 PDF도 맞춰진다
  await saveDoc(page, '두 쪽');
  await openSpace(page, '기본');
  await lib(page).getByRole('button', { name: '두 쪽 열기' }).click();
  await page.locator('.page-view').getByRole('button', { name: '삭제' }).click();
  await expect(page.locator('.page-view .header-title')).toHaveText(/^1 \/ 1/);
  await page.reload();
  await expectPages(page, 0); // 지운 쪽이 '찍는 중'으로 새어 나오지 않는다
  await openSpace(page, '기본');
  await expect(cards(page)).toContainText('1쪽');
  await expect.poll(stored).toEqual({ pages: 1, trash: 0 });
});

test('끌어서 순서 바꾸기: 썸네일을 길게 눌러 끌면 그 자리로 옮겨지고, 새로고침 뒤에도 남는다', async ({ page }) => {
  await page.goto(DEV);
  // 1쪽: 카메라(가로로 긴 가상 화면), 2~3쪽: 세로 문서
  await page.getByRole('button', { name: '촬영' }).click();
  await page.getByRole('button', { name: '확인' }).click();
  await expectPages(page, 1, 20_000);
  await addPhoto(page);
  await addPhoto(page);
  await openPage(page, 0);
  const thumbs = page.locator('.review-strip .thumb:not(.add)');
  /** 썸네일이 가로로 긴가 (쪽 순서 확인용) */
  const wide = () => thumbs.evaluateAll((els) => els.map((e) => { const i = e.querySelector('img')!; return i.naturalWidth > i.naturalHeight; }));
  expect(await wide()).toEqual([true, false, false]);

  const center = async (i: number) => { const b = (await thumbs.nth(i).boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  // 짧게 누르고 움직이면 끌기가 아니다 (줄 넘기기): 순서 그대로
  let a = await center(0), c = await center(2);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(c.x + 20, c.y, { steps: 4 });
  await page.mouse.up();
  expect(await wide()).toEqual([true, false, false]);

  // 길게 누른 뒤 끝으로 끈다: 1쪽이 3쪽 자리로
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await expect(page.locator('.review-strip')).toHaveClass(/sorting/);
  await page.mouse.move(c.x + 20, c.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(wide).toEqual([false, false, true]);
  await expect(page.locator('.page-view .header-title')).toHaveText('3 / 3'); // 보고 있던 쪽을 따라간다

  // 가운데로: 3쪽을 2쪽 자리로
  a = await center(2); c = await center(1);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.move(c.x - 6, c.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(wide).toEqual([false, true, false]);

  await page.reload();
  await openPage(page, 0);
  await expect.poll(wide).toEqual([false, true, false]);
  // 앞/뒤 버튼도 같은 방식으로 옮긴다
  await openPage(page, 1);
  await page.getByRole('button', { name: '앞으로 옮기기' }).click();
  await expect.poll(wide).toEqual([true, false, false]);
});

test('설정의 저장 공간: 기기에 남은 공간과 보관 방식을 보여 주고, 안전하게 보관하기를 요청한다', async ({ page }) => {
  await page.addInitScript(() => {
    let kept = false;
    StorageManager.prototype.estimate = async () => ({ usage: 0.5e9, quota: 2.6e9 });
    StorageManager.prototype.persisted = async () => kept;
    StorageManager.prototype.persist = async () => (kept = true);
  });
  await page.goto(DEV);
  await page.getByRole('button', { name: '설정' }).click();
  const storage = page.getByRole('region', { name: '저장 공간' });
  await expect(storage).toContainText('남은 공간약 2.1GB');
  await expect(storage).toContainText('임시 보관');
  await storage.getByRole('button', { name: /안전하게 보관하기/ }).click();
  await expect(storage).toContainText('안전하게 보관 중');
  await expect(storage.getByRole('button', { name: /안전하게 보관하기/ })).toHaveCount(0);
});
