import { expect, test } from '@playwright/test';
import { A4, DEV, expectPages, fixture, inspectPage, openPage, PREVIEW } from './helpers';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';

test('촬영 → 모서리 맞추기 → 썸네일, 새로고침 후에도 남고 삭제된다', async ({ page }) => {
  await page.goto(DEV);
  await expect(page.getByRole('button', { name: '촬영' })).toBeEnabled();
  await page.getByRole('button', { name: '촬영' }).click();
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeVisible();
  await expect(page.getByRole('radio', { name: '선명' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: '확인' }).click();
  await expectPages(page, 1);
  await page.reload();
  await expectPages(page, 1);
  await openPage(page, 0);
  await page.getByRole('button', { name: '삭제' }).click();
  await expectPages(page, 0);
  await expect(page.locator('.page-view')).toHaveCount(0); // 마지막 쪽을 지우면 검토 화면이 닫힌다
});

test('사진 → 문서를 찾아 A4 비율로 펴고, 선명 필터가 그림자를 지운다', async ({ page }) => {
  await page.goto(DEV);
  await page.locator('input[type=file]').setInputFiles(fixture);
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '확인' }).click();
  await openPage(page, 0);
  const sharp = await inspectPage(page);
  console.log('선명', sharp);
  expect(Math.abs(sharp.w / sharp.h - A4)).toBeLessThan(0.02);
  expect(Math.min(sharp.left, sharp.right)).toBeGreaterThan(225);
  expect(Math.abs(sharp.left - sharp.right)).toBeLessThan(15);

  // 다시 보정: 원본 필터면 그림자가 그대로 남아야 한다 (원본·설정이 보관됐는지)
  await page.getByRole('button', { name: '자르기' }).click();
  await page.getByRole('radio', { name: '원본' }).click();
  await page.getByRole('button', { name: '확인' }).click();
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeHidden();
  const original = await inspectPage(page);
  console.log('원본', original);
  expect(original.right - original.left).toBeGreaterThan(40);

  await page.getByRole('button', { name: '자르기' }).click();
  await page.getByRole('radio', { name: '흑백' }).click();
  await page.getByRole('button', { name: '확인' }).click();
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeHidden();
  const bw = await inspectPage(page);
  console.log('흑백', bw);
  expect(bw.pure).toBeGreaterThan(0.97); // JPEG 압축으로 경계에 중간 밝기가 조금 생긴다
  expect(sharp.pure).toBeLessThan(bw.pure);
});

test('모서리를 끌면 사각형이 따라 움직인다', async ({ page }) => {
  await page.goto(DEV);
  await page.locator('input[type=file]').setInputFiles(fixture);
  const polygon = page.locator('.editor polygon');
  await expect(polygon).toBeVisible({ timeout: 20_000 });
  const before = await polygon.getAttribute('points');
  const box = (await page.locator('.handle[data-corner="0"] circle').last().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 60, { steps: 5 });
  await expect(page.locator('.loupe')).toBeVisible();
  await page.mouse.up();
  expect(await polygon.getAttribute('points')).not.toBe(before);
});

test('실험 페이지: OpenCV가 샘플 문서의 네 모서리를 찾는다', async ({ page }) => {
  await page.goto(`${DEV}/lab.html`);
  await page.locator('#pick').setInputFiles(fixture);
  const out = page.locator('#cvOut');
  await expect(out).toContainText('원근 보정', { timeout: 30_000 });
  const text = await out.textContent();
  console.log(text);
  const pts = [...text!.matchAll(/\((\d+),(\d+)\)/g)].map((m) => [+m[1], +m[2]]);
  const truth = [[1199, 1087], [2564, 1178], [2334, 3338], [445, 2899]];
  expect(pts).toHaveLength(4);
  pts.forEach(([x, y], i) => {
    expect(Math.abs(x - truth[i][0])).toBeLessThan(60);
    expect(Math.abs(y - truth[i][1])).toBeLessThan(60);
  });
  const [, w, h] = text!.match(/→ (\d+)×(\d+)\)/)!.map(Number);
  expect(Math.abs(w / h - A4)).toBeLessThan(0.02);
});

test('빌드본 전체 흐름 (오프라인): 문서 + 펼친 책 → 3쪽 PDF', async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.goto(PREVIEW);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload(); // 서비스 워커가 페이지를 제어하게
  // 처음 한 번 OpenCV를 받아 캐시 (설치 직후 한 번은 온라인이어야 한다)
  await page.locator('input[type=file]').setInputFiles(fixture);
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' })).toBeVisible({ timeout: 20_000 });

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.space-chip')).toHaveText('기본');
  // AI 모델과 ONNX Runtime wasm도 서비스 워커 캐시에서 (못 받으면 'AI 대신 OpenCV'로 나온다)
  await expect(page.locator('.detect-status')).toHaveText('인식 중(AI)', { timeout: 30_000 });
  // 1쪽: 비스듬히 찍은 A4 문서
  await page.locator('input[type=file]').setInputFiles(fixture);
  await page.getByRole('button', { name: '확인' }).click();
  await expectPages(page, 1, 20_000);
  // 2~3쪽: 펼친 책 → 두 쪽으로 나눠 휜 페이지 펴기
  await page.getByRole('button', { name: '책' }).click();
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/book-gentle.jpg');
  // 수직선은 상자 폭이 0이라 toBeVisible 대신 존재만 본다
  await expect(page.locator('.editor line.split')).toHaveCount(1, { timeout: 20_000 });
  await page.getByRole('button', { name: '확인' }).click();
  await expectPages(page, 3, 30_000);
  await openPage(page, 0);
  await expect(page.locator('.thumb .warn')).toHaveCount(0);
  await page.getByRole('button', { name: '닫기' }).click();
  // PDF (pdf-lib도 오프라인 캐시에서)
  await page.getByRole('button', { name: /PDF 저장/ }).click();
  await expect(page.getByRole('dialog', { name: 'PDF 준비됨' })).toContainText('3쪽');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '기기에 저장' }).click()]);
  const pdf = await PDFDocument.load(readFileSync(await download.path()));
  const sizes = pdf.getPages().map((p) => p.getSize());
  console.log('오프라인 PDF 페이지(pt)', sizes);
  expect(sizes).toHaveLength(3);
  expect(Math.abs(sizes[0].width / sizes[0].height - A4)).toBeLessThan(0.02); // A4 문서
  sizes.slice(1).forEach((s) => expect(s.height).toBeGreaterThan(s.width)); // 책 두 쪽은 세로
  await context.setOffline(false);
});

test('PDF: 페이지 순서를 바꾸고, 사진 비율 그대로 PDF로 저장한다', async ({ page }) => {
  await page.goto(DEV);
  // 1쪽: 카메라(16:9 가상 화면, 사각형 없음 → 거의 전체), 2쪽: A4 문서 사진
  await page.getByRole('button', { name: '촬영' }).click();
  await page.getByRole('button', { name: '확인' }).click();
  await expectPages(page, 1);
  await page.locator('input[type=file]').setInputFiles(fixture);
  await page.getByRole('button', { name: '확인' }).click();
  await expectPages(page, 2);

  // 순서 바꾸기: 1쪽을 뒤로 → 새로고침해도 A4 문서가 1쪽
  await openPage(page, 0);
  await page.getByRole('button', { name: '뒤로 옮기기' }).click();
  await expect(page.locator('.header-title')).toHaveText('2 / 2');
  await page.reload();
  await openPage(page, 0);
  const first = await inspectPage(page);
  expect(Math.abs(first.w / first.h - A4)).toBeLessThan(0.02);
  await page.getByRole('button', { name: '닫기' }).click();

  await page.getByRole('button', { name: /PDF 저장/ }).click();
  await expect(page.getByRole('dialog', { name: 'PDF 준비됨' })).toContainText('2쪽');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '기기에 저장' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^scan-\d{8}-\d{6}\.pdf$/);
  const pdf = await PDFDocument.load(readFileSync(await download.path()));
  const sizes = pdf.getPages().map((p) => p.getSize());
  console.log('PDF 페이지 크기(pt)', sizes);
  expect(sizes).toHaveLength(2);
  expect(Math.round(sizes[0].height)).toBe(842); // A4 긴 변
  expect(Math.abs(sizes[0].width - 595)).toBeLessThan(15); // A4 짧은 변
  expect(sizes[1].width).toBeGreaterThan(sizes[1].height); // 가로 사진은 가로 페이지

  // 저장하면 찍던 쪽은 문서로 넘어간다: 시트를 닫으면 새 문서를 찍을 준비가 돼 있다
  await page.getByRole('dialog', { name: 'PDF 준비됨' }).getByRole('button', { name: '닫기' }).click();
  await expectPages(page, 0);
});

test('여러 장 불러오기: 한 장씩 확인 또는 자동 보정을 고른다', async ({ page }) => {
  await page.goto(DEV);
  const input = page.locator('input[type=file]');
  await input.setInputFiles([fixture, fixture]);
  await page.getByRole('button', { name: /한 장씩 모서리 확인/ }).click();
  await expect(page.getByRole('button', { name: '건너뛰기' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '확인' }).click();
  await expect(page.getByRole('button', { name: '취소' })).toBeVisible(); // 마지막 장
  await page.getByRole('button', { name: '확인' }).click();
  await expectPages(page, 2);

  await input.setInputFiles([fixture, fixture]);
  await expect(page.getByRole('dialog', { name: '여러 장 불러오기' })).toContainText('목록에서');
  await page.getByRole('button', { name: /자동으로 보정/ }).click();
  await expectPages(page, 4, 20_000);
});

test('겹쳐 찍기 정렬: 조금 밀리거나 돈 프레임은 쓰고, 전혀 다른 프레임은 버린다', async ({ page }) => {
  await page.goto(`${DEV}/lab.html`);
  const r = await page.evaluate(async () => {
    const path = '/src/scan/client.ts'; // 브라우저에서 Vite 개발 서버가 내준다
    const { scan } = await import(/* @vite-ignore */ path) as typeof import('../src/scan/client');
    const img = new Image();
    img.src = '/tests/fixtures/document.jpg';
    await img.decode();
    type G = OffscreenCanvasRenderingContext2D;
    const frame = (draw: (g: G) => void) => {
      const c = new OffscreenCanvas(1512, 2016);
      const g = c.getContext('2d')!;
      draw(g);
      return createImageBitmap(c);
    };
    const base = (g: G) => g.drawImage(img, 0, 0, 1512, 2016);
    const frames = await Promise.all([
      frame(base),
      frame((g) => { g.translate(9, -6); base(g); }),
      frame((g) => { g.translate(756, 1008); g.rotate(0.006); g.translate(-756, -1008); base(g); }),
      frame((g) => { g.fillStyle = '#888'; g.fillRect(0, 0, 1512, 2016); g.fillStyle = '#000'; g.fillRect(200, 300, 400, 900); }),
    ]);
    return scan.capture(frames);
  });
  console.log('겹쳐 찍기', { used: r.used, total: r.total, quad: !!r.quad });
  expect(r.total).toBe(4);
  expect(r.used).toBe(3);
  expect(r.quad).not.toBeNull();
});

test('책 모드: 펼친 책을 두 쪽으로 나눠 펴고, 나누는 선을 옮길 수 있다', async ({ page }) => {
  await page.goto(DEV);
  await page.getByRole('button', { name: '책' }).click();
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/book-strong.jpg');
  const line = page.locator('.editor line.split');
  await expect(line).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: '두 쪽 나누기' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '휜 페이지 펴기' })).toHaveAttribute('aria-pressed', 'true');
  // 책등(가운데 그림자)을 찾았는지: 나누는 선이 사진 가로 가운데 근처
  const x = Number(await line.getAttribute('x1'));
  expect(Math.abs(x - 4032 / 2)).toBeLessThan(250);
  const before = await line.getAttribute('x2');
  const box = (await page.locator('.split-handle[data-split="1"] circle').last().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 2, box.y, { steps: 3 });
  await page.mouse.up();
  expect(await line.getAttribute('x2')).not.toBe(before);

  await page.getByRole('button', { name: '확인' }).click();
  await expectPages(page, 2, 20_000);
  for (const i of [0, 1]) {
    await openPage(page, i);
    const p = await inspectPage(page);
    expect(p.h / p.w, `${i + 1}쪽은 세로 페이지`).toBeGreaterThan(1.2);
    await expect(page.locator('.page-note')).toHaveCount(0);
  }
  await expect(page.locator('.thumb .warn')).toHaveCount(0);
});

test('책 모드: 글줄이 없으면 펴기 실패를 표시하고 원근 보정만 쓴다', async ({ page }) => {
  await page.goto(DEV);
  await page.getByRole('button', { name: '책' }).click();
  await page.getByRole('button', { name: '촬영' }).click(); // 가상 카메라 화면에는 글자가 없다
  await page.getByRole('button', { name: '확인' }).click();
  await expectPages(page, 2, 20_000);
  await openPage(page, 0);
  await expect(page.locator('.thumb .warn')).toHaveCount(2);
  await expect(page.locator('.page-note')).toContainText('휜 페이지 펴기 실패');
});

test('설정에서 고른 기본 필터를 기억하고 새 페이지에 쓴다', async ({ page }) => {
  await page.goto(DEV);
  await page.getByRole('button', { name: '설정' }).click();
  const group = page.getByRole('radiogroup', { name: '기본 필터' });
  await expect(group.getByRole('radio', { name: '선명' })).toHaveAttribute('aria-checked', 'true');
  await group.getByRole('radio', { name: '회색조' }).click();
  await page.reload();
  await page.getByRole('button', { name: '설정' }).click();
  await expect(page.getByRole('radiogroup', { name: '기본 필터' }).getByRole('radio', { name: '회색조' })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('button', { name: '닫기' }).click();
  await page.getByRole('button', { name: '촬영' }).click();
  await expect(page.getByRole('dialog', { name: '모서리 맞추기' }).getByRole('radio', { name: '회색조' })).toHaveAttribute('aria-checked', 'true');
});
