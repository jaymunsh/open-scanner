import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { addPhoto, DEV, fakeShare, newSpace, openSpace, saveDoc, sharedFiles } from './helpers';

// 문서 안에서 사진을 골라 옮기기(떼어내기)·내보내기·지우기, 보관함에서 문서 합치기. 옮기기·합치기도 6초 안에 되돌린다.
test.describe.configure({ timeout: 120_000 });

type DbDoc = { id: string; name: string; spaceId: string; pages: number; pageIds?: string[] };
/** 보관함 문서와 공간 이름, 쪽 이미지 크기 */
const db = (page: Page) => page.evaluate(async () => {
  const d = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('open-scanner'); q.onsuccess = () => r(q.result); });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const all = (s: string) => new Promise<any[]>((r) => { const q = d.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
  const [docs, pages, spaces] = [await all('docs'), await all('pages'), await all('spaces')];
  d.close();
  const size: Record<string, number> = {}, order: Record<string, number> = {};
  for (const p of pages) { size[p.id] = p.image.size; order[p.id] = p.createdAt; }
  const space: Record<string, string> = { default: '기본' };
  for (const s of spaces) space[s.id] = s.name;
  return {
    docs: docs.map((x) => ({ id: x.id, name: x.name, spaceId: space[x.spaceId] ?? x.spaceId, pages: x.pages, pageIds: x.pageIds })) as DbDoc[],
    size, order,
  };
});
const byName = (docs: DbDoc[], name: string) => docs.find((d) => d.name === name);
/** 문서의 쪽을 보이는 순서(createdAt)대로 */
const ordered = (s: Awaited<ReturnType<typeof db>>, d: DbDoc) => [...d.pageIds!].sort((a, b) => s.order[a] - s.order[b]);

/** n쪽짜리 문서를 저장한다 */
async function makeDoc(page: Page, name: string, n: number) {
  for (let i = 0; i < n; i++) await addPhoto(page);
  await saveDoc(page, name);
}

/** 보관함에서 문서를 열고 '선택'을 눌러 고르기 화면을 연다 */
async function pickIn(page: Page, space: string, name: string) {
  const lib = await openSpace(page, space);
  await lib.getByRole('button', { name: `${name} 열기` }).click();
  await page.locator('.page-view').getByRole('button', { name: '선택' }).click();
  return page.getByRole('dialog', { name: '사진 고르기' });
}

test('고른 사진만 내보내기: 사진은 고른 순서대로 번호를 붙이고, PDF에는 고른 쪽만. 원래 문서는 그대로', async ({ page }) => {
  await fakeShare(page, 'ok');
  await page.goto(DEV);
  await makeDoc(page, '계약서', 3);
  const pick = await pickIn(page, '기본', '계약서');
  await expect(pick.getByRole('button', { name: '고른 0장 내보내기' })).toBeDisabled();
  await pick.getByRole('button', { name: '1쪽', exact: true }).click();
  await pick.getByRole('button', { name: '3쪽', exact: true }).click();
  await expect(pick.locator('.header-title')).toHaveText('2장 고름');
  await pick.getByRole('button', { name: '고른 2장 내보내기' }).click();
  const ex = page.getByRole('dialog', { name: '내보내기' });
  await expect(ex.getByRole('heading')).toHaveText('고른 2장 내보내기');
  await ex.getByRole('radio', { name: '사진(JPEG)' }).click();
  await expect(ex.getByText(/^사진 2개/)).toBeVisible({ timeout: 20_000 });
  await ex.getByRole('button', { name: '공유' }).click();
  expect((await sharedFiles(page, 2)).map((f) => f.name)).toEqual(['계약서-01.jpg', '계약서-02.jpg']);

  await ex.getByRole('radio', { name: 'PDF' }).click();
  await expect(ex.getByText(/^PDF 1개/)).toBeVisible({ timeout: 20_000 });
  const [dl] = await Promise.all([page.waitForEvent('download'), ex.getByRole('button', { name: '기기에 저장' }).click()]);
  expect(dl.suggestedFilename()).toBe('계약서.pdf');
  expect((await PDFDocument.load(readFileSync((await dl.path())!))).getPageCount()).toBe(2);
  await ex.getByRole('button', { name: '닫기' }).click();
  expect(byName((await db(page)).docs, '계약서')!.pageIds).toHaveLength(3);

  // 전체 선택·해제
  await pick.getByRole('button', { name: '전체 선택' }).click();
  await expect(pick.locator('.header-title')).toHaveText('3장 고름');
  await pick.getByRole('button', { name: '전체 해제' }).click();
  await expect(pick.locator('.header-title')).toHaveText('사진 고르기');
});

test('옮기기: 고른 사진은 원래 문서에서 빠지고 대상 공간의 새 문서가 된다. 되돌리면 그대로. 같은 공간은 떼어내기', async ({ page }) => {
  await page.goto(DEV);
  await (await newSpace(page, '영수증')).getByRole('button', { name: '만들기' }).click();
  await page.locator('.space-chip').click();
  await page.getByRole('button', { name: /^기본/ }).click();
  await makeDoc(page, '계약서', 3);
  const before = byName((await db(page)).docs, '계약서')!;

  let pick = await pickIn(page, '기본', '계약서');
  await pick.getByRole('button', { name: '2쪽', exact: true }).click();
  await pick.getByRole('button', { name: '고른 1장 옮기기' }).click();
  await page.getByRole('dialog', { name: '고른 1장을 어디로 옮길까요?' }).getByRole('button', { name: /^영수증/ }).click();
  await expect(page.getByRole('status').filter({ hasText: '1쪽을 ‘영수증’ 새 문서로 옮겼어요' })).toBeVisible();
  await expect(page.locator('.page-view .header-title')).toHaveText(/\/ 2/);
  let s = await db(page);
  const moved = byName(s.docs, '계약서 일부')!;
  expect(moved).toMatchObject({ spaceId: '영수증', pages: 1, pageIds: [before.pageIds![1]] });
  expect(byName(s.docs, '계약서')!.pageIds).toEqual([before.pageIds![0], before.pageIds![2]]);

  // 되돌리기: 새 문서는 없어지고 쪽이 제자리로
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(page.locator('.page-view .header-title')).toHaveText(/\/ 3/);
  s = await db(page);
  expect(byName(s.docs, '계약서 일부')).toBeUndefined();
  expect(byName(s.docs, '계약서')!.pageIds).toEqual(before.pageIds);

  // 같은 공간 = 떼어내기. 닫으면 원래 문서의 PDF도 2쪽으로 다시 만든다
  await page.locator('.page-view').getByRole('button', { name: '선택' }).click();
  pick = page.getByRole('dialog', { name: '사진 고르기' });
  await pick.getByRole('button', { name: '3쪽', exact: true }).click();
  await pick.getByRole('button', { name: '고른 1장 옮기기' }).click();
  await page.getByRole('dialog', { name: /어디로 옮길까요/ }).getByRole('button', { name: /^기본/ }).click();
  await expect(page.getByRole('status').filter({ hasText: '‘기본’ 새 문서로 옮겼어요' })).toBeVisible();
  await page.locator('.page-view').getByRole('button', { name: '닫기' }).click();
  const lib = page.getByRole('dialog', { name: '보관함' });
  await expect(lib.locator('.doc-card')).toHaveCount(2);
  s = await db(page);
  expect(byName(s.docs, '계약서')).toMatchObject({ spaceId: '기본', pages: 2 });
  expect(byName(s.docs, '계약서 일부')).toMatchObject({ spaceId: '기본', pages: 1, pageIds: [before.pageIds![2]] });
});

test('전부 옮기면 원래 문서는 사라지고 보관함으로 돌아간다. 되돌리면 원래 문서가 돌아온다', async ({ page }) => {
  await page.goto(DEV);
  await (await newSpace(page, '영수증')).getByRole('button', { name: '만들기' }).click();
  await page.locator('.space-chip').click();
  await page.getByRole('button', { name: /^기본/ }).click();
  await makeDoc(page, '메모', 2);
  const before = byName((await db(page)).docs, '메모')!;

  const pick = await pickIn(page, '기본', '메모');
  await pick.getByRole('button', { name: '전체 선택' }).click();
  await pick.getByRole('button', { name: '고른 2장 옮기기' }).click();
  await page.getByRole('dialog', { name: /어디로 옮길까요/ }).getByRole('button', { name: /^영수증/ }).click();
  const lib = page.getByRole('dialog', { name: '보관함' });
  await expect(lib).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: '2쪽을 ‘영수증’ 새 문서로 옮겼어요' })).toBeVisible();
  await expect(lib.getByText('이 공간은 아직 비어 있어요')).toBeVisible();
  let s = await db(page);
  expect(s.docs.map((d) => d.name)).toEqual(['메모 일부']);
  expect(byName(s.docs, '메모 일부')).toMatchObject({ spaceId: '영수증', pageIds: before.pageIds });
  await expect(page.locator('.stack')).toHaveAttribute('data-count', '0'); // 찍는 중인 새 문서로 새지 않는다

  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(lib.locator('.doc-card')).toHaveCount(1);
  s = await db(page);
  expect(s.docs).toEqual([before]);
});

test('지우기: 고른 사진을 지우고 되돌린다. 모든 쪽은 지우지 않는다', async ({ page }) => {
  await page.goto(DEV);
  await makeDoc(page, '보고서', 3);
  let pick = await pickIn(page, '기본', '보고서');
  await pick.getByRole('button', { name: '전체 선택' }).click();
  await pick.getByRole('button', { name: '고른 3장 삭제' }).click();
  await expect(page.getByRole('status').filter({ hasText: '모든 쪽은 지울 수 없어요' })).toBeVisible();
  await pick.getByRole('button', { name: '전체 해제' }).click();
  await pick.getByRole('button', { name: '1쪽', exact: true }).click();
  await pick.getByRole('button', { name: '2쪽', exact: true }).click();
  await pick.getByRole('button', { name: '고른 2장 삭제' }).click();
  await expect(pick).toHaveCount(0);
  await expect(page.locator('.page-view .header-title')).toHaveText(/^1 \/ 1/);
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(page.locator('.page-view .header-title')).toHaveText(/\/ 3/);
  pick = page.getByRole('dialog', { name: '사진 고르기' });
  await expect(pick).toHaveCount(0);
});

test('합치기: 고른 순서대로 한 문서로 합쳐 바로 연다. 원본을 남기거나, 지우고 되돌린다', async ({ page }) => {
  await page.goto(DEV);
  await makeDoc(page, '가', 2);
  // 나는 흑백으로 찍어 쪽 이미지가 가와 다르다 (순서 확인용)
  await page.getByRole('button', { name: '설정' }).click();
  await page.getByRole('dialog', { name: '설정' }).getByRole('radio', { name: '흑백' }).click();
  await page.getByRole('dialog', { name: '설정' }).getByRole('button', { name: '닫기' }).click();
  await makeDoc(page, '나', 1);
  const s0 = await db(page);
  const ga = byName(s0.docs, '가')!, na = byName(s0.docs, '나')!;
  expect(s0.size[na.pageIds![0]]).not.toBe(s0.size[ga.pageIds![0]]);

  const merge = async (keep: boolean) => {
    const open = page.getByRole('dialog', { name: '보관함' });
    const lib = (await open.count()) ? open : await openSpace(page, '기본'); // 되돌리면 보던 공간으로 돌아와 있다
    await lib.getByRole('button', { name: '선택' }).click();
    await lib.getByRole('checkbox', { name: '나 고르기' }).check(); // 나 → 가 순서로 고른다
    await expect(lib.getByRole('button', { name: '고른 1개 합치기' })).toBeDisabled();
    await lib.getByRole('checkbox', { name: '가 고르기' }).check();
    await lib.getByRole('button', { name: '고른 2개 합치기' }).click();
    const sheet = page.getByRole('dialog', { name: '문서 합치기' });
    await expect(sheet.locator('.merge-list li')).toHaveText([/^나/, /^가/]);
    await expect(sheet.getByRole('radio', { name: '원본 문서 남기기' })).toHaveAttribute('aria-checked', 'true');
    if (!keep) await sheet.getByRole('radio', { name: '합친 뒤 원본 지우기' }).click();
    await sheet.getByRole('button', { name: '3쪽 합치기' }).click();
    // 바로 열린다
    await expect(page.locator('.page-view .header-title')).toHaveText(/^1 \/ 3/);
    await expect(page.locator('.page-view .header-title')).toContainText('나 외 1개');
  };

  // 원본 남기기: 쪽을 복제해 나1, 가1, 가2 순서
  await merge(true);
  let s = await db(page);
  expect(s.docs.map((d) => d.name).sort()).toEqual(['가', '나', '나 외 1개']);
  const m = byName(s.docs, '나 외 1개')!;
  expect(m.pages).toBe(3);
  expect(ordered(s, m).map((id) => s.size[id])).toEqual([na, ga, ga].map((d, i) => s.size[d.pageIds![[0, 0, 1][i]]]));
  expect(m.pageIds!.some((id) => ga.pageIds!.includes(id) || na.pageIds!.includes(id))).toBe(false);
  // 되돌리면 합친 문서와 복제한 쪽이 없어지고 보관함으로
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(page.getByRole('dialog', { name: '보관함' })).toBeVisible();
  s = await db(page);
  expect(s.docs.map((d) => d.name).sort()).toEqual(['가', '나']);
  expect(Object.keys(s.size)).toHaveLength(3);

  // 원본 지우기: 같은 쪽을 새 문서가 가져간다. 되돌리면 원본이 그대로 돌아온다
  await merge(false);
  s = await db(page);
  expect(s.docs.map((d) => d.name)).toEqual(['나 외 1개']);
  expect(ordered(s, s.docs[0])).toEqual([...na.pageIds!, ...ga.pageIds!]);
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(page.getByRole('dialog', { name: '보관함' })).toBeVisible();
  s = await db(page);
  expect(s.docs.map((d) => d.name).sort()).toEqual(['가', '나']);
  expect(byName(s.docs, '가')!.pageIds).toEqual(ga.pageIds);
  expect(byName(s.docs, '나')!.pageIds).toEqual(na.pageIds);
  await expect(page.getByRole('dialog', { name: '보관함' }).locator('.doc-card')).toHaveCount(2);
});

test('PC 받기 주소: 설정과 PC로 보내기 화면에서 전체 주소를 보이고 복사한다', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(DEV);
  await page.getByRole('button', { name: '설정' }).click();
  const pc = page.getByRole('region', { name: 'PC로 받기' });
  await expect(pc.getByLabel('PC 받기 주소')).toHaveText(`${DEV}/receive`);
  await pc.getByRole('button', { name: '주소 복사' }).click();
  await expect(pc.getByRole('status')).toHaveText('주소를 복사했어요');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${DEV}/receive`);
});
