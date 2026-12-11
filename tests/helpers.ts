import { expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';

// 다른 작업 폴더와 동시에 돌릴 때는 TEST_PORT=5295 처럼 포트를 바꾼다 (빌드본은 +1)
export const PORT = Number(process.env.TEST_PORT ?? 5195);
export const DEV = `http://127.0.0.1:${PORT}`;
export const PREVIEW = `http://127.0.0.1:${PORT + 1}`;
// 가짜 카메라는 MediaDevices.prototype.getUserMedia에 심는다 (navigator.mediaDevices에 직접 심으면 WebKit에서 가끔 사라진다: iphone.spec.ts)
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

/** 앨범 사진 한 장을 쪽으로 추가한다 (모서리 확인까지) */
export async function addPhoto(page: Page, file = fixture) {
  await page.locator('.dock input[type=file]').setInputFiles(file);
  await page.getByRole('button', { name: '확인' }).click({ timeout: 20_000 });
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toHaveCount(0, { timeout: 30_000 });
}

/** PDF 저장 → (이름을 주면 바꾸고) 시트를 닫는다. 닫으면 찍던 쪽은 문서로 넘어가 더미가 빈다. */
export async function saveDoc(page: Page, name?: string) {
  await page.locator('.dock').getByRole('button', { name: 'PDF 저장' }).click();
  const sheet = page.getByRole('dialog', { name: 'PDF 준비됨' });
  await expect(sheet).toContainText('공간에 저장했어요', { timeout: 30_000 });
  if (name) await sheet.getByLabel('PDF 이름').fill(name);
  await sheet.getByRole('button', { name: '닫기' }).click();
  await expectPages(page, 0);
}

/** 보관함을 열고(닫혀 있으면) 그 작업 공간으로 들어간다 */
export async function openSpace(page: Page, name: string) {
  const lib = page.getByRole('dialog', { name: '보관함' });
  if (!(await lib.count())) await page.locator('.dock').getByRole('button', { name: '보관함' }).click();
  await lib.getByRole('button', { name: new RegExp(`^${name} 공간 열기`) }).click();
  return lib;
}

/** 촬영 화면에서 새 작업 공간을 만들어 고른다 */
export async function newSpace(page: Page, name: string) {
  await page.locator('.space-chip').click();
  await page.getByRole('button', { name: /새 작업 공간/ }).click();
  await page.getByLabel('공간 이름').fill(name);
  return page.getByRole('dialog', { name: '새 작업 공간' });
}

/** ZIP 안 파일 이름. 내용 확인(CRC)까지 한다. macOS unzip은 UTF-8 이름을 깨뜨려서 Python zipfile로 연다 */
export const zipNames = (path: string) =>
  execFileSync('python3', ['-c', 'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print("\\n".join(z.namelist()))', path]).toString().trim().split('\n');

/** 공유를 흉내 낸다: mode가 ok면 받은 파일을 window.__shared에 남기고, fail이면 거절, none이면 공유 기능이 없는 브라우저 */
export async function fakeShare(page: Page, mode: 'ok' | 'fail' | 'none') {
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
export async function sharedFiles(page: Page, n: number) {
  const get = () => page.evaluate(() => (window as unknown as { __shared: { name: string; type: string; w: number; h: number }[] }).__shared);
  await expect.poll(async () => (await get()).length).toBe(n);
  return get();
}
