import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { addPhoto, DEV, newSpace, saveDoc, zipNames } from './helpers';

// 보관함 백업: 설정 → 백업 만들기(ZIP) → 지우기 → 가져오기로 똑같이 돌아온다. 합치기(건너뛰기·사본), 형식 버전.
test.describe.configure({ timeout: 120_000 });

/** IndexedDB에 든 것을 비교하기 좋은 모양으로 */
const snapshot = (page: Page) => page.evaluate(async () => {
  const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open('open-scanner'); q.onsuccess = () => r(q.result); });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const all = (s: string) => new Promise<any[]>((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
  const [docs, pages, spaces] = [await all('docs'), await all('pages'), await all('spaces')];
  db.close();
  const by = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
  return {
    docs: docs.sort(by).map((d) => ({ id: d.id, name: d.name, spaceId: d.spaceId, pages: d.pages, pdf: d.blob.size, thumb: d.thumb?.size, pageIds: d.pageIds, createdAt: d.createdAt })),
    pages: pages.sort(by).map((p) => ({ id: p.id, image: p.image.size, thumb: p.thumb.size, original: p.original?.size, quad: !!p.quad, filter: p.filter, w: p.width, h: p.height, createdAt: p.createdAt })),
    spaces: spaces.filter((s) => s.id !== 'default').sort(by).map((s) => ({ id: s.id, name: s.name, color: s.color, filter: s.filter, quality: s.quality })),
    filter: localStorage.getItem('os-filter'),
  };
});

/** 앱이 쓰는 데이터를 모두 지운다 (첫 실행 안내는 본 것으로) */
async function wipe(page: Page) {
  await page.route('**/__blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(`${DEV}/__blank`);
  await page.evaluate(() => new Promise((r) => { localStorage.clear(); (localStorage.setItem('os-onboarded', '1'), localStorage.setItem('os-seen-changes', '9999')); const q = indexedDB.deleteDatabase('open-scanner'); q.onsuccess = q.onerror = q.onblocked = r; }));
  await page.goto(DEV);
}

const settings = async (page: Page) => {
  await page.getByRole('button', { name: '설정' }).click();
  return page.getByRole('dialog', { name: '설정' });
};

async function makeBackup(page: Page, originals: boolean) {
  await (await settings(page)).getByRole('button', { name: /보관함 백업 만들기/ }).click();
  const sheet = page.getByRole('dialog', { name: '보관함 백업' });
  await expect(sheet.getByRole('radio', { name: '원본 포함' })).toContainText(/약 \d+\.\dMB/);
  await sheet.getByRole('radio', { name: originals ? '원본 포함' : '원본 빼기' }).click();
  await sheet.getByRole('button', { name: '백업 만들기' }).click();
  const [dl] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: '기기에 저장' }).click({ timeout: 30_000 })]);
  expect(dl.suggestedFilename()).toMatch(/^open-scanner-backup-\d{8}-\d{6}\.zip$/);
  await sheet.getByRole('button', { name: '닫기' }).click();
  await page.getByRole('dialog', { name: '설정' }).getByRole('button', { name: '닫기' }).click();
  return (await dl.path())!;
}

/** 설정 → 백업에서 가져오기. file: 경로 또는 {이름, 내용} */
async function restore(page: Page, file: string | { name: string; mimeType: string; buffer: Buffer }) {
  await (await settings(page)).getByRole('button', { name: /백업에서 가져오기/ }).click();
  const sheet = page.getByRole('dialog', { name: '백업에서 가져오기' });
  await sheet.getByLabel('백업 파일').setInputFiles(file);
  return sheet;
}

test('백업 → 모두 지우기 → 가져오기(전부 바꾸기)하면 공간·문서·쪽·원본·설정이 그대로 돌아온다', async ({ page }) => {
  await page.goto(DEV);
  await (await settings(page)).getByRole('radio', { name: '흑백' }).click(); // 앱 기본 필터도 백업에 든다
  await page.getByRole('dialog', { name: '설정' }).getByRole('button', { name: '닫기' }).click();
  await addPhoto(page);
  await addPhoto(page);
  await saveDoc(page, '계약서');
  const form = await newSpace(page, '영수증');
  await form.locator('summary').click();
  await form.getByRole('radiogroup', { name: '내보내기 화질' }).getByRole('radio', { name: '작게' }).click();
  await form.getByRole('button', { name: '만들기' }).click();
  await addPhoto(page);
  await saveDoc(page, '점심');
  const before = await snapshot(page);
  expect(before.docs).toHaveLength(2);
  expect(before.pages.every((p) => p.original)).toBe(true);

  const path = await makeBackup(page, true);
  expect(zipNames(path)).toContain('backup.json');

  await wipe(page);
  expect((await snapshot(page)).docs).toHaveLength(0);
  const sheet = await restore(page, path);
  await expect(sheet.getByRole('status')).toContainText('작업 공간 2개 · 문서 2개 · 원본 사진 포함');
  await sheet.getByRole('radio', { name: '전부 바꾸기' }).click();
  await sheet.getByRole('button', { name: '가져오기' }).click();
  const ask = page.getByRole('dialog', { name: '보관함 바꾸기' });
  await expect(ask).toContainText('되돌릴 수 없어요');
  await ask.getByRole('button', { name: '전부 바꾸기' }).click();
  await expect(page.getByRole('status').filter({ hasText: '문서 2개를 가져왔어요' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '확인' }).click();
  await page.waitForLoadState();

  expect(await snapshot(page)).toEqual(before);
  // 화면에서도: 보관함에 두 공간, 다시 열어 고칠 수 있는 문서
  await page.getByRole('button', { name: '보관함' }).click();
  await expect(page.getByRole('button', { name: /^영수증 공간 열기, 문서 1개/ })).toContainText('작게');
  await page.getByRole('button', { name: /^기본 공간 열기/ }).click();
  await page.getByRole('button', { name: '계약서 열기' }).click();
  await expect(page.locator('.page-view .header-title')).toHaveText(/^1 \/ 2/);
});

test('합치기: 같은 문서는 건너뛰거나 사본으로. 원본을 뺀 백업은 작고 원본 없이 돌아온다', async ({ page }) => {
  await page.goto(DEV);
  await addPhoto(page);
  await saveDoc(page, '메모');
  const withOrig = await makeBackup(page, true);
  const noOrig = await makeBackup(page, false);
  expect(readFileSync(noOrig).length).toBeLessThan(readFileSync(withOrig).length * 0.8);

  // 그대로 다시 합치면 이미 있어 건너뛴다
  let sheet = await restore(page, withOrig);
  await expect(sheet.getByRole('radio', { name: '건너뛰기' })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('button', { name: '가져오기' }).click();
  await expect(page.getByRole('status').filter({ hasText: '문서 0개를 가져왔어요 · 이미 있는 1개는 건너뜀' })).toBeVisible();
  await page.getByRole('button', { name: '확인' }).click();
  await page.waitForLoadState();
  expect((await snapshot(page)).docs).toHaveLength(1);

  // 사본으로: 새 id, 이름에 (사본), 쪽도 따로
  sheet = await restore(page, noOrig);
  await sheet.getByRole('radio', { name: '사본으로 추가' }).click();
  await sheet.getByRole('button', { name: '가져오기' }).click();
  await expect(page.getByRole('status').filter({ hasText: '문서 1개를 가져왔어요' })).toBeVisible();
  await page.getByRole('button', { name: '확인' }).click();
  await page.waitForLoadState();
  const s = await snapshot(page);
  expect(s.docs.map((d) => d.name).sort()).toEqual(['메모', '메모 (사본)']);
  const copy = s.docs.find((d) => d.name === '메모 (사본)')!, orig = s.docs.find((d) => d.name === '메모')!;
  expect(copy.id).not.toBe(orig.id);
  expect(copy.pageIds![0]).not.toBe(orig.pageIds![0]);
  const copyPage = s.pages.find((p) => p.id === copy.pageIds![0])!;
  expect(copyPage.original).toBeUndefined();
  expect(copyPage.quad).toBe(false);
});

test('형식 버전: 새 버전 백업·다른 ZIP은 거절하고, 예전 모양(공간 없던 때·PDF만 있는 문서) 백업은 맞춰 가져온다', async ({ page }) => {
  await page.goto(DEV);
  const make = (manifest: object, extra: Record<string, string> = {}) => page.evaluate(async ([manifest, extra]) => {
    const { zip } = await import('/src/utils/share.ts' as string);
    const files = Object.entries(extra).map(([name, body]) => ({ name, blob: new Blob([body]) }));
    if (manifest) files.push({ name: 'backup.json', blob: new Blob([JSON.stringify(manifest)]) });
    const u = new Uint8Array(await (await zip(files)).arrayBuffer());
    let s = ''; for (const b of u) s += String.fromCharCode(b);
    return btoa(s);
  }, [manifest, extra] as const);
  const file = async (manifest: object | null, extra?: Record<string, string>) =>
    ({ name: 'b.zip', mimeType: 'application/zip', buffer: Buffer.from(await make(manifest as object, extra), 'base64') });

  let sheet = await restore(page, await file({ app: 'open-scanner', version: 2, docs: [], spaces: [] }));
  await expect(sheet.getByRole('alert')).toContainText('더 새 버전 앱에서 만든 백업이에요(형식 2)');
  await sheet.getByLabel('백업 파일').setInputFiles(await file(null, { 'photo.jpg': 'x' }));
  await expect(sheet.getByRole('alert')).toContainText('Open Scanner 백업 파일이 아니에요');
  await sheet.getByLabel('백업 파일').setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await expect(sheet.getByRole('alert')).toContainText('ZIP 파일이 아니에요');

  // 형식 1이지만 공간 정보가 없는 예전 문서(PDF만): 기본 공간에 PDF만 있는 문서로
  await sheet.getByLabel('백업 파일').setInputFiles(await file(
    { app: 'open-scanner', version: 1, createdAt: Date.UTC(2026, 0, 2), origin: 'old-temp.example.com', docs: [{ id: 'legacy', name: '작년 계약서', createdAt: 1, pages: 3, size: 9, blob: 'docs/legacy.pdf' }], spaces: [] },
    { 'docs/legacy.pdf': '%PDF-1.4 legacy' },
  ));
  await expect(sheet.getByRole('status')).toContainText('다른 주소(old-temp.example.com)에서 만든 백업이에요');
  await sheet.getByRole('button', { name: '가져오기' }).click();
  await expect(page.getByRole('status').filter({ hasText: '문서 1개를 가져왔어요' })).toBeVisible();
  await page.getByRole('button', { name: '확인' }).click();
  await page.waitForLoadState();
  const s = await snapshot(page);
  expect(s.docs).toEqual([{ id: 'legacy', name: '작년 계약서', spaceId: 'default', pages: 3, pdf: 15, thumb: undefined, pageIds: undefined, createdAt: 1 }]);
  await page.getByRole('button', { name: '보관함' }).click();
  await page.getByRole('button', { name: /^기본 공간 열기/ }).click();
  await expect(page.locator('.doc-card')).toContainText('PDF만');
});
