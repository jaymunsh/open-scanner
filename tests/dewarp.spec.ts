import { expect, test } from '@playwright/test';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DEV } from './helpers';

// 휜 페이지 펴기 평가: 전후 비교 이미지를 docs/dewarp/에 남기고, 글줄이 더 곧아졌는지 확인한다.
// 합성 펼친 책 2장(tests/fixtures/book-*.jpg)은 책 모드 전체 흐름(찾기 → 나누기 → 펴기)으로,
// DEWARP_SAMPLES=폴더 를 주면 그 안의 한 쪽짜리 실제 사진도 사진 전체를 한 페이지로 보고 편다.
// DEWARP_OUT=docs/dewarp 를 주면 전후 비교 이미지와 results.json을 거기에 쓴다.
type Row = { name: string; dewarpMs?: number; fail?: string; before: { spans: number; rms: number }; after: { spans: number; rms: number } };

async function runSamples(page: import('@playwright/test').Page, files: { name: string; b64: string; book: boolean }[]) {
  return page.evaluate(async (files) => {
    const path = '/src/scan/client.ts';
    const { scan } = await import(/* @vite-ignore */ path) as typeof import('../src/scan/client');
    const detectPath = '/src/scan/detect.ts';
    const { splitQuad } = await import(/* @vite-ignore */ detectPath) as typeof import('../src/scan/detect');
    const toBlob = (b64: string) => fetch(`data:image/jpeg;base64,${b64}`).then((r) => r.blob());
    const sideBySide = async (a: Blob, b: Blob) => {
      const [ia, ib] = await Promise.all([createImageBitmap(a), createImageBitmap(b)]);
      const H = 1100, wa = Math.round(ia.width * H / ia.height), wb = Math.round(ib.width * H / ib.height);
      const c = new OffscreenCanvas(wa + wb + 24, H);
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, H);
      g.drawImage(ia, 0, 0, wa, H); g.drawImage(ib, wa + 24, 0, wb, H);
      const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = ''; for (const x of buf) s += String.fromCharCode(x);
      return btoa(s);
    };
    const rows = [];
    for (const f of files) {
      const blob = await toBlob(f.b64);
      const found = await scan.find(blob, f.book);
      const full = [{ x: 0, y: 0 }, { x: found.width, y: 0 }, { x: found.width, y: found.height }, { x: 0, y: found.height }] as const;
      const quads = f.book && found.quad && found.split ? splitQuad(found.quad, found.split) : [found.quad ?? [...full]];
      for (const [i, q] of quads.entries()) {
        const name = quads.length > 1 ? `${f.name}-${i ? 'R' : 'L'}` : f.name;
        const flat = await scan.process(blob, q as never, 'original', false);
        const curved = await scan.process(blob, q as never, 'original', true);
        rows.push({
          name, dewarpMs: curved.dewarpMs, fail: curved.dewarpFail,
          before: await scan.measure(flat.image), after: await scan.measure(curved.image),
          image: await sideBySide(flat.image, curved.image),
        });
      }
    }
    return rows;
  }, files);
}

test('휜 페이지 펴기: 합성 펼친 책 + (있으면) 실제 사진', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(`${DEV}/lab.html`);
  const b64 = (p: string) => readFileSync(p).toString('base64');
  const files = [
    { name: 'book-gentle', b64: b64('tests/fixtures/book-gentle.jpg'), book: true },
    { name: 'book-strong', b64: b64('tests/fixtures/book-strong.jpg'), book: true },
  ];
  const extra = process.env.DEWARP_SAMPLES;
  if (extra) for (const f of readdirSync(extra).filter((n) => /\.jpe?g$/i.test(n))) files.push({ name: f.replace(/\.\w+$/, ''), b64: b64(`${extra}/${f}`), book: false });
  const rows = await runSamples(page, files);
  const out = process.env.DEWARP_OUT;
  const table: Row[] = [];
  for (const r of rows) {
    if (out) writeFileSync(`${out}/${r.name}.jpg`, Buffer.from(r.image, 'base64'));
    const { image: _, ...row } = r;
    table.push(row);
  }
  console.log(JSON.stringify(table));
  if (out) writeFileSync(`${out}/results.json`, JSON.stringify(table, null, 1) + '\n');
  for (const r of table.filter((x) => x.name.startsWith('book-'))) {
    expect(r.fail, r.name).toBeUndefined();
    expect(r.after.rms, r.name).toBeLessThan(r.before.rms);
  }
});
