import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { addPhoto, DEV, openSpace } from './helpers';

// 내보내기: 형식(PDF / 사진 JPEG)·화질(고화질·보통·작게)·용지(사진 비율 / A4), 공유가 안 될 때 기기에 저장(ZIP).

/** ZIP 안 파일 이름. 내용 확인(CRC)까지 한다. macOS unzip은 UTF-8 이름을 깨뜨려서 Python zipfile로 연다 */
export const zipNames = (path: string) =>
  execFileSync('python3', ['-c', 'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print("\\n".join(z.namelist()))', path]).toString().trim().split('\n');

type Row = { quality: string; w: number; h: number; size: number; bwW: number; bwH: number; bwSize: number };

/** 브라우저 안에서 src/export.ts를 직접 불러 쪽 하나(실제 사진 3024×4032)와 흑백 글자 쪽을 화질별로 줄여 본다 */
async function measure(page: Page) {
  await page.goto(DEV);
  return page.evaluate(async () => {
    const m = await import('/src/export.ts' as string);
    const photo = await (await fetch('/tests/fixtures/document.jpg')).blob();
    // 흑백 필터 쪽: 흰 바탕에 작은 글자
    const c = document.createElement('canvas'); c.width = 2480; c.height = 3508;
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#000'; g.font = '28px serif';
    for (let y = 80; y < c.height; y += 40) g.fillText('작은 글자도 또렷하게 Small text stays legible 0123456789 '.repeat(2), 60, y);
    const bw = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.92));
    const pg = (image: Blob, width: number, height: number, filter: string) => ({ id: 'x', createdAt: 0, width, height, image, thumb: image, filter });
    const dims = async (b: Blob) => { const i = await createImageBitmap(b); return [i.width, i.height]; };
    const rows = [];
    for (const quality of ['high', 'normal', 'small']) {
      const a = await m.pageJpeg(pg(photo, 3024, 4032, 'sharp'), quality);
      const b = await m.pageJpeg(pg(bw, 2480, 3508, 'bw'), quality);
      const [w, h] = await dims(a), [bwW, bwH] = await dims(b);
      rows.push({ quality, w, h, size: a.size, bwW, bwH, bwSize: b.size });
    }
    const est = await m.estimate([pg(photo, 3024, 4032, 'sharp')], 'jpg');
    // PDF: 세로 사진 한 쪽 + 가로 사진 한 쪽
    const wide = document.createElement('canvas'); wide.width = 1600; wide.height = 900;
    wide.getContext('2d')!.fillRect(0, 0, 10, 10);
    const wideJpg = await new Promise<Blob>((r) => wide.toBlob((b) => r(b!), 'image/jpeg', 0.9));
    const pages = [pg(photo, 3024, 4032, 'sharp'), pg(wideJpg, 1600, 900, 'sharp')];
    const b64 = async (b: Blob) => { const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 1e4) s += String.fromCharCode(...u.subarray(i, i + 1e4)); return btoa(s); };
    const pdf = {} as Record<string, string>;
    for (const [k, o] of Object.entries({ fit: { quality: 'high', paper: 'fit' }, a4: { quality: 'high', paper: 'a4' }, small: { quality: 'small', paper: 'fit' } })) pdf[k] = await b64(await m.makePdf(pages, o));
    const share = await import('/src/utils/share.ts' as string);
    const zip = await b64(await share.zip([new File([photo], '문서-01.jpg'), new File([bw], '문서-02.jpg')]));
    return { rows: rows as Row[], est, pdf, zip, photoSize: photo.size };
  });
}

test('화질별 쪽 JPEG: 긴 변·용량이 줄고, 흑백 쪽은 작게에서도 해상도를 지킨다. PDF 용지(A4 맞춤)와 ZIP', async ({ page }) => {
  const r = await measure(page);
  const [high, normal, small] = r.rows;
  console.log('화질별 결과 (3024×4032 사진 / 2480×3508 흑백 글자 쪽)');
  for (const x of r.rows) console.log(`${x.quality}\t${x.w}×${x.h}\t${(x.size / 1e6).toFixed(2)}MB\t흑백 ${x.bwW}×${x.bwH}\t${(x.bwSize / 1e6).toFixed(2)}MB`);
  console.log('예상 용량', r.est);

  expect([high.w, high.h]).toEqual([3024, 4032]);
  expect(high.size).toBe(r.photoSize); // 고화질은 다시 압축하지 않는다
  expect(Math.max(normal.w, normal.h)).toBe(2000);
  expect(Math.max(small.w, small.h)).toBe(1400);
  expect(normal.size).toBeLessThan(high.size * 0.6);
  expect(small.size).toBeLessThan(normal.size);
  // 흑백 쪽: 작게여도 긴 변 2000 아래로 내리지 않는다
  expect(Math.max(small.bwW, small.bwH)).toBe(2000);
  expect(Math.max(high.bwW, high.bwH)).toBe(3508);
  // 예상 용량은 실제와 같은 크기 (표본이 곧 전부라 거의 같다)
  expect(Math.abs(r.est.small - small.size) / small.size).toBeLessThan(0.05);
  expect(r.est.high).toBe(high.size);

  const sizes = async (b64: string) => (await PDFDocument.load(Buffer.from(b64, 'base64'))).getPages().map((p) => p.getSize());
  const near = (a: { width: number; height: number }, w: number, h: number) => expect([Math.round(a.width), Math.round(a.height)]).toEqual([w, h]);
  const [fit0, fit1] = await sizes(r.pdf.fit);
  near(fit0, 632, 842); // 사진 비율 그대로, 긴 변 842pt
  near(fit1, 842, 474);
  const [a40, a41] = await sizes(r.pdf.a4);
  near(a40, 595, 842); // A4 세로
  near(a41, 842, 595); // 가로 사진은 A4를 눕힌다
  expect(Buffer.from(r.pdf.small, 'base64').length).toBeLessThan(Buffer.from(r.pdf.fit, 'base64').length * 0.4);

  // ZIP: 다른 프로그램으로 열린다 (한글 이름)
  const dir = mkdtempSync(join(tmpdir(), 'os-zip-'));
  writeFileSync(join(dir, 'a.zip'), Buffer.from(r.zip, 'base64'));
  expect(zipNames(join(dir, 'a.zip'))).toEqual(['문서-01.jpg', '문서-02.jpg']);
});

/** 공유를 흉내 낸다: mode가 ok면 받은 파일을 window.__shared에 남기고, fail이면 거절, none이면 공유 기능이 없는 브라우저 */
async function fakeShare(page: Page, mode: 'ok' | 'fail' | 'none') {
  await page.addInitScript((mode) => {
    const w = window as unknown as { __shared: { name: string; type: string; size: number; w: number; h: number }[] };
    w.__shared = [];
    if (mode === 'none') {
      Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
      return;
    }
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async ({ files }: { files: File[] }) => {
        if (mode === 'fail') throw new DOMException('막힘', 'NotAllowedError');
        for (const f of files) { const b = await createImageBitmap(f).catch(() => null); w.__shared.push({ name: f.name, type: f.type, size: f.size, w: b?.width ?? 0, h: b?.height ?? 0 }); }
      },
    });
  }, mode);
}

/** 흉내 낸 공유 시트가 받은 파일 (n개가 될 때까지 기다린다) */
async function sharedFiles(page: Page, n: number) {
  const get = () => page.evaluate(() => (window as unknown as { __shared: { name: string; type: string; w: number; h: number }[] }).__shared);
  await expect.poll(async () => (await get()).length).toBe(n);
  return get();
}

/** 쪽 n장을 찍고 PDF 저장 시트를 연다 */
async function savedSheet(page: Page, n: number, name = '회의') {
  await page.goto(DEV);
  for (let i = 0; i < n; i++) await addPhoto(page);
  await page.locator('.dock').getByRole('button', { name: 'PDF 저장' }).click();
  const sheet = page.getByRole('dialog', { name: 'PDF 준비됨' });
  await expect(sheet).toContainText('공간에 저장했어요', { timeout: 30_000 });
  await sheet.getByLabel('PDF 이름').fill(name);
  await sheet.getByLabel('PDF 이름').blur();
  return sheet;
}

test('사진으로 내보내기: 쪽마다 JPEG를 한 번에 공유하고, 고르기 전에 화질별 예상 용량을 보인다', async ({ page }) => {
  await fakeShare(page, 'ok');
  const sheet = await savedSheet(page, 2);
  await sheet.getByRole('radio', { name: '사진(JPEG)' }).click();
  await expect(sheet.locator('.name-field .ext')).toHaveText('-01.jpg');
  await expect(sheet.getByRole('radio', { name: '용지' })).toHaveCount(0); // 용지는 PDF만
  for (const q of ['고화질', '보통', '작게']) await expect(sheet.getByRole('radio', { name: q })).toContainText(/약 \d+\.\dMB/);
  await sheet.getByRole('radio', { name: '작게' }).click();
  await expect(sheet.getByRole('status').filter({ hasText: '사진 2개' })).toBeVisible({ timeout: 20_000 });
  await sheet.getByRole('button', { name: '공유' }).click();
  const shared = await sharedFiles(page, 2);
  expect(shared.map((f) => f.name)).toEqual(['회의-01.jpg', '회의-02.jpg']);
  for (const f of shared) { expect(f.type).toBe('image/jpeg'); expect(Math.max(f.w, f.h)).toBeLessThanOrEqual(1400); }
});

test('공유가 실패하면 ZIP으로 기기에 저장하고, 공유 기능이 없으면 기기에 저장(ZIP)만 보인다', async ({ page, browser }) => {
  await fakeShare(page, 'fail');
  const sheet = await savedSheet(page, 2, '영수증');
  await sheet.getByRole('radio', { name: '사진(JPEG)' }).click();
  await expect(sheet.getByRole('button', { name: '공유' })).toBeEnabled({ timeout: 20_000 });
  const [zip] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: '공유' }).click()]);
  expect(zip.suggestedFilename()).toBe('영수증.zip');
  await expect(sheet.getByText('공유하지 못해 ZIP으로 기기에 저장했어요')).toBeVisible();
  expect(zipNames((await zip.path())!)).toEqual(['영수증-01.jpg', '영수증-02.jpg']);

  // PDF는 한 파일이라 그대로 내려받는다 (A4에 맞춤으로 다시 만든 것)
  await sheet.getByRole('radio', { name: 'PDF' }).click();
  await sheet.getByRole('radio', { name: 'A4에 맞춤' }).click();
  await expect(sheet.getByRole('status').filter({ hasText: 'PDF 1개' })).toBeVisible({ timeout: 20_000 });
  const [pdf] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: '기기에 저장' }).click()]);
  expect(pdf.suggestedFilename()).toBe('영수증.pdf');
  const doc = await PDFDocument.load(readFileSync((await pdf.path())!));
  for (const p of doc.getPages()) expect([Math.round(p.getWidth()), Math.round(p.getHeight())]).toEqual([595, 842]);

  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [{ origin: DEV, localStorage: [{ name: 'os-onboarded', value: '1' }] }] }, permissions: ['camera'] });
  const p2 = await ctx.newPage();
  await fakeShare(p2, 'none');
  const s2 = await savedSheet(p2, 2);
  await s2.getByRole('radio', { name: '사진(JPEG)' }).click();
  await expect(s2.getByRole('button', { name: '기기에 저장(ZIP)' })).toBeEnabled({ timeout: 20_000 });
  await expect(s2.getByRole('button', { name: '공유' })).toHaveCount(0);
  await ctx.close();
});

test('기본 내보내기 설정은 기억되고, 작업 공간의 화질이 먼저. 보관함 여러 개 고르기에서도 같은 선택', async ({ page }) => {
  await fakeShare(page, 'ok');
  await page.goto(DEV);
  await page.getByRole('button', { name: '설정' }).click();
  const st = page.getByRole('dialog', { name: '설정' });
  await st.getByRole('radiogroup', { name: '기본 형식' }).getByRole('radio', { name: '사진(JPEG)' }).click();
  await st.getByRole('radiogroup', { name: '기본 화질' }).getByRole('radio', { name: '보통' }).click();
  await st.getByRole('button', { name: '닫기' }).click();
  await page.reload();

  const sheet = await savedSheet(page, 1, '메모');
  await expect(sheet.getByRole('radio', { name: '사진(JPEG)' })).toHaveAttribute('aria-checked', 'true');
  await expect(sheet.getByRole('radio', { name: '보통' })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByRole('button', { name: '닫기' }).click();

  // 공간에 '작게'를 정해 두면 그 공간 문서는 작게로 시작한다
  const lib = await openSpace(page, '기본');
  await lib.getByRole('button', { name: '공간 설정' }).click();
  const ed = page.getByRole('dialog', { name: '작업 공간 설정' });
  await ed.getByRole('radiogroup', { name: '내보내기 화질' }).getByRole('radio', { name: '작게' }).click();
  await ed.getByRole('button', { name: '저장' }).click();
  await lib.getByRole('button', { name: '메모 더 보기' }).click();
  const doc = page.getByRole('dialog', { name: '문서' });
  await expect(doc.getByRole('radio', { name: '작게' })).toHaveAttribute('aria-checked', 'true');
  await doc.getByRole('button', { name: '닫기' }).click();

  await lib.getByRole('button', { name: '선택' }).click();
  await lib.getByRole('checkbox').first().check();
  await lib.getByRole('button', { name: '고른 1개 내보내기' }).click();
  const ex = page.getByRole('dialog', { name: '내보내기' });
  await expect(ex.getByRole('radio', { name: '작게' })).toHaveAttribute('aria-checked', 'true');
  await expect(ex.getByRole('radio', { name: '사진(JPEG)' })).toHaveAttribute('aria-checked', 'true');
  await ex.getByRole('button', { name: '공유' }).click();
  const shared = await sharedFiles(page, 1);
  expect(shared.map((f) => f.name)).toEqual(['메모-01.jpg']);
  expect(Math.max(shared[0].w, shared[0].h)).toBeLessThanOrEqual(1400);
});
