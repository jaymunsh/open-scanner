import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { DEV, expectPages, fixture, openSpace } from './helpers';

// PC로 보내기: 한 브라우저 안의 두 창(PC 받기 페이지, 폰 앱)을 실제 WebRTC로 잇는다.
// 연결 중개에 PeerJS 공개 브로커를 쓰므로 인터넷이 필요하다.
test.describe.configure({ timeout: 120_000 });

async function openReceiver(browser: Browser, opfs = false) {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const pc = await ctx.newPage();
  // 저장 폴더 고르기를 브라우저 내부 저장소(OPFS)로 바꿔 자동으로 확인한다
  if (opfs) await pc.addInitScript(() => { (window as unknown as { showDirectoryPicker: () => unknown }).showDirectoryPicker = () => navigator.storage.getDirectory(); });
  await pc.goto(`${DEV}/receive`);
  await expect(pc.locator('.receive-status')).toHaveText('폰을 기다리는 중', { timeout: 30_000 });
  const code = (await pc.getByLabel('연결 코드').textContent())!.replace(/\D/g, '');
  expect(code).toMatch(/^\d{6}$/);
  return { pc, code };
}

/** 사진 한 장을 페이지로 추가하고 PDF 시트까지 연다 */
async function phoneWithPdf(phone: Page) {
  await phone.goto(DEV);
  await phone.locator('input[type=file]').setInputFiles(fixture);
  await phone.getByRole('button', { name: '확인' }).click({ timeout: 30_000 });
  await expectPages(phone, 1);
  await phone.getByRole('button', { name: /PDF 저장/ }).click();
  await phone.getByRole('button', { name: /PC로 보내기/ }).click();
}

test('코드 입력으로 연결해 PDF를 보내고, 형식을 사진으로 바꾸면 쪽 JPEG를 보낸다. PC가 다운로드로 저장한다', async ({ browser, page: phone }) => {
  const { pc, code } = await openReceiver(browser);
  await phoneWithPdf(phone);

  // 틀린 코드는 연결되지 않는다
  const wrong = String((Number(code) + 1) % 1e6).padStart(6, '0');
  await phone.getByLabel('연결 코드').fill(wrong);
  await phone.getByRole('button', { name: '연결' }).click();
  await expect(phone.getByRole('alert')).toContainText('찾지 못했습니다', { timeout: 30_000 });

  await phone.getByLabel('연결 코드').fill(`${code.slice(0, 3)} ${code.slice(3)}`);
  await phone.getByRole('button', { name: '연결' }).click();
  await expect(phone.getByText('PC에 연결됨')).toBeVisible({ timeout: 30_000 });
  await expect(pc.locator('.receive-status')).toHaveText('폰 1대 연결됨');

  const downloads: Buffer[] = [];
  const names: string[] = [];
  pc.on('download', async (d) => { names.push(d.suggestedFilename()); downloads.push(readFileSync((await d.path())!)); });
  await phone.getByRole('button', { name: /^보내기/ }).click();
  await expect(phone.getByText('PDF를 보냈습니다')).toBeVisible({ timeout: 60_000 });

  // 연결은 이번 사용 동안 기억: 닫았다 다시 열면 바로 연결됨. 내보내기 시트에서 고른 형식·화질대로 보낸다
  await phone.getByRole('button', { name: '닫기' }).click();
  const sheet = phone.getByRole('dialog', { name: 'PDF 준비됨' });
  await sheet.getByRole('radio', { name: '사진(JPEG)' }).click();
  await sheet.getByRole('radio', { name: '작게' }).click();
  await sheet.getByRole('button', { name: /PC로 보내기/ }).click();
  await expect(phone.getByText('PC에 연결됨')).toBeVisible();
  await expect(phone.getByText(/PC에 연결됨 · scan-\d{8}-\d{6}-01\.jpg/)).toBeVisible();
  await phone.getByRole('button', { name: /^보내기/ }).click();
  await expect(phone.getByText('파일을 보냈습니다')).toBeVisible({ timeout: 60_000 });
  await expect(pc.getByLabel('받은 파일').locator('li')).toHaveCount(2);
  await expect.poll(() => downloads.length).toBe(2);
  expect(names[0]).toMatch(/^scan-\d{8}-\d{6}\.pdf$/);
  expect(names[1]).toMatch(/^scan-\d{8}-\d{6}-01\.jpg$/);
  expect(downloads[0].subarray(0, 5).toString()).toBe('%PDF-');
  expect([...downloads[1].subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);

  // PC 받기 페이지를 닫으면 폰에 이유가 뜬다
  await pc.close({ runBeforeUnload: true }); // 실제 탭 닫기처럼 pagehide가 돈다
  await expect(phone.getByRole('alert')).toContainText('연결이 끊겼습니다', { timeout: 30_000 });
});

test('PC 화면의 QR을 카메라로 비추면 연결되고, 고른 폴더에 저장한다', async ({ browser }) => {
  const { pc } = await openReceiver(browser, true);
  await pc.getByRole('button', { name: '저장 폴더 고르기' }).click();
  await expect(pc.getByText('폴더에 바로 저장합니다')).toBeVisible();
  const svg = await pc.locator('.receive-qr svg').evaluate((e) => e.outerHTML);

  // 폰 카메라 = PC 화면의 QR을 비추는 영상
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const phone = await ctx.newPage();
  await phone.addInitScript((svg) => {
    MediaDevices.prototype.getUserMedia = async () => {
      const c = document.createElement('canvas');
      c.width = 1280; c.height = 960;
      const g = c.getContext('2d')!;
      const img = new Image();
      img.src = 'data:image/svg+xml;base64,' + btoa(svg);
      await img.decode();
      const draw = () => { g.fillStyle = '#777'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 390, 230, 500, 500); };
      draw();
      setInterval(draw, 100);
      return c.captureStream(10);
    };
  }, svg);
  await phoneWithPdf(phone);
  await expect(phone.getByText('PC에 연결됨')).toBeVisible({ timeout: 30_000 });
  await phone.getByRole('button', { name: /보내기/ }).click();
  await expect(phone.getByText('PDF를 보냈습니다')).toBeVisible({ timeout: 60_000 });
  await expect(pc.getByLabel('받은 파일').locator('li')).toHaveCount(1);
  const saved = await pc.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    const out: { name: string; head: string }[] = [];
    for await (const [name, h] of (dir as unknown as AsyncIterable<[string, FileSystemFileHandle]>)) {
      out.push({ name, head: await (await h.getFile()).slice(0, 5).text() });
    }
    return out;
  });
  expect(saved).toHaveLength(1);
  expect(saved[0].name).toMatch(/\.pdf$/);
  expect(saved[0].head).toBe('%PDF-');
});

test('PC는 PDF·JPEG가 아닌 것, 내용이 다른 것, 이상한 이름을 받지 않거나 고쳐 저장한다', async ({ browser, page: phone }) => {
  const { pc, code } = await openReceiver(browser);
  await phone.goto(DEV);
  const results = await phone.evaluate(async (code) => {
    const src = '/src/transfer.ts'; // Vite 개발 서버가 주는 모듈
    const t = (await import(/* @vite-ignore */ src)) as typeof import('../src/transfer');
    const Peer = await t.loadPeer();
    const peer = new Peer(t.PEER_OPTIONS);
    await t.peerReady(peer);
    const conn = peer.connect(t.PEER_PREFIX + code, { serialization: 'raw', reliable: true });
    await new Promise<void>((r) => conn.once('open', () => r()));
    const attempt = (f: File) => t.sendFile(conn, f, () => {}).then((n: string) => `saved:${n}`, (e: Error) => e.message);
    return [
      await attempt(new File(['<script>'], 'x.html', { type: 'text/html' })),
      await attempt(new File(['not a pdf'], 'x.pdf', { type: 'application/pdf' })),
      await attempt(new File(['%PDF-1.4 ok'], '../../../Windows/CON.pdf', { type: 'application/pdf' })),
      await attempt(new File(['%PDF-1.4 ok'], 'a<b>:c?.exe', { type: 'application/pdf' })),
      await attempt(new File(['%PDF-1.4', new Uint8Array(20e6)], 'big.pdf', { type: 'application/pdf' })), // 조각 나눠 보내기
    ];
  }, code);
  expect(results[0]).toContain('PDF·JPEG·ZIP만 받습니다');
  expect(results[1]).toContain('PDF·JPEG·ZIP이 아닙니다');
  expect(results[2]).toMatch(/^saved:scan-\d+\.pdf$/);
  expect(results[3]).toBe('saved:abc.pdf');
  expect(results[4]).toBe('saved:big.pdf');
  await expect(pc.getByLabel('받은 파일').locator('li')).toHaveCount(3);
  await expect(pc.getByLabel('받은 파일').locator('li').first()).toContainText('20.0MB');
});

/** 사진 한 장으로 PDF를 만들어 보관함에 남기고 시트를 닫는다 */
async function makeDoc(phone: Page) {
  await phone.locator('input[type=file]').setInputFiles(fixture);
  await phone.getByRole('button', { name: '확인' }).click({ timeout: 30_000 });
  await phone.getByRole('button', { name: /PDF 저장/ }).click();
  await expect(phone.getByText('공간에 저장했어요')).toBeVisible({ timeout: 30_000 });
  await phone.getByRole('dialog', { name: 'PDF 준비됨' }).getByRole('button', { name: '닫기' }).click();
}

/** 보관함의 문서 시트(더 보기)를 열어 이름을 바꾼다 */
async function renameDoc(phone: Page, index: number, name: string) {
  const lib = phone.getByRole('dialog', { name: '보관함' });
  await lib.getByRole('button', { name: / 더 보기$/ }).nth(index).click();
  const sheet = phone.getByRole('dialog', { name: '문서' });
  await sheet.getByLabel('PDF 이름').fill(name);
  await sheet.getByRole('button', { name: '닫기' }).click();
}

test('PDF를 만들면 보관함에 남고, 새로고침 뒤에도 이름 바꾸기·삭제가 된다', async ({ page: phone }) => {
  await phone.goto(DEV);
  await makeDoc(phone);
  await makeDoc(phone);
  await phone.reload();
  const lib = await openSpace(phone, '기본');
  const items = lib.getByLabel('내 스캔').locator('li');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('1쪽');
  await renameDoc(phone, 0, '계약서');
  await expect(items.first()).toContainText('계약서');
  await phone.reload();
  await openSpace(phone, '기본');
  await expect(items.first()).toContainText('계약서');
  await lib.getByRole('button', { name: '계약서 더 보기' }).click();
  await phone.getByRole('dialog', { name: '문서' }).getByRole('button', { name: '삭제', exact: true }).click();
  await phone.getByRole('dialog', { name: '문서 지우기' }).getByRole('button', { name: '지우기' }).click();
  await expect(items).toHaveCount(1);
  await expect(items).not.toContainText('계약서');
});

test('보관함에서 여러 개 골라 PC로 보내고, 연결된 채로 파일 앱의 JPEG도 다시 보낸다', async ({ browser, page: phone }) => {
  const { pc, code } = await openReceiver(browser);
  const names: string[] = [];
  pc.on('download', (d) => names.push(d.suggestedFilename()));
  await phone.goto(DEV);
  await makeDoc(phone);
  await makeDoc(phone);
  const lib = await openSpace(phone, '기본');
  await renameDoc(phone, 0, '영수증 모음');
  await lib.getByRole('button', { name: '선택' }).click();
  await expect(lib.getByRole('button', { name: /내보내기/ })).toBeDisabled(); // 고르기 전
  for (const box of await lib.getByRole('checkbox').all()) await box.check();
  await lib.getByRole('button', { name: '고른 2개 내보내기' }).click();
  await phone.getByRole('dialog', { name: '내보내기' }).getByRole('button', { name: /PC로 보내기/ }).click();

  const send = phone.getByRole('dialog', { name: 'PC로 보내기' });
  await send.getByLabel('연결 코드').fill(code);
  await send.getByRole('button', { name: '연결' }).click();
  await expect(send.getByText('PC에 연결됨 · 파일 2개')).toBeVisible({ timeout: 30_000 });
  await send.getByRole('button', { name: /^보내기/ }).click();
  await expect(send.getByText('2개 파일을 보냈습니다')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => names.length).toBe(2);
  expect(names).toContain('영수증 모음.pdf');
  // 같은 연결로 한 번 더
  await send.getByRole('button', { name: /^다시 보내기/ }).click();
  await expect.poll(() => names.length, { timeout: 60_000 }).toBe(4);
  await send.getByRole('button', { name: '닫기' }).click();

  // 파일 앱에서 고르기: PDF·JPEG가 아닌 것은 빼고, 이미 연결돼 있어 바로 보낸다
  await lib.locator('input[type=file]').setInputFiles([
    { name: 'document.jpg', mimeType: 'image/jpeg', buffer: readFileSync(fixture) },
    { name: 'memo.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') },
  ]);
  await expect(lib.getByText('PDF·JPEG가 아닌 1개는 뺐습니다')).toBeVisible();
  await expect(send.getByText('PC에 연결됨 · document.jpg')).toBeVisible();
  await send.getByRole('button', { name: /^보내기/ }).click();
  await expect(send.getByText('파일을 보냈습니다')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => names.length).toBe(5);
  expect(names[4]).toBe('document.jpg');
  await expect(pc.getByLabel('받은 파일').locator('li')).toHaveCount(5);
});

test('폰에서 /receive를 열면 QR 대신 PC에서 열라는 안내가 먼저 보인다', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  const phone = await ctx.newPage();
  await phone.goto(`${DEV}/receive`);
  await expect(phone.getByRole('alert')).toContainText('이 페이지는 PC에서 여세요');
  await expect(phone.getByRole('alert')).toContainText('보관함 → PC로 보내기');
  await expect(phone.locator('.receive-qr')).toHaveCount(0);
  await expect(phone.getByRole('link', { name: 'Open Scanner 앱 열기' })).toHaveAttribute('href', '/');
  await phone.getByRole('button', { name: '그래도 이 기기에서 받기' }).click();
  await expect(phone.getByLabel('연결 QR 코드')).toBeVisible();
  await ctx.close();
});
