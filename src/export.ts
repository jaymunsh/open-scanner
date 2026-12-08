// 내보내기: 형식(PDF / 쪽마다 JPEG), 화질(고화질·보통·작게), PDF 용지(사진 비율 / A4). 기본값은 설정에 기억한다.
import type { Page } from './store';
import { loadImageFile, toCanvas, toJpeg } from './utils/image';

export type Format = 'pdf' | 'jpg';
export type Quality = 'high' | 'normal' | 'small';
export type Paper = 'fit' | 'a4';
export type ExportOpts = { format: Format; quality: Quality; paper: Paper };

/** side: 긴 변 상한(0이면 원본 그대로). A4 긴 변 11.7인치 기준 2000px ≈ 170dpi, 1400px ≈ 120dpi. */
export const QUALITIES: { id: Quality; label: string; note: string; side: number; q: number }[] = [
  { id: 'high', label: '고화질', note: '원본 해상도', side: 0, q: 0.92 },
  { id: 'normal', label: '보통', note: '긴 변 2000px', side: 2000, q: 0.82 },
  { id: 'small', label: '작게', note: '긴 변 1400px · 용량 우선', side: 1400, q: 0.7 },
];
export const isQuality = (x: unknown): x is Quality => QUALITIES.some((q) => q.id === x);
export const qualityLabel = (x: unknown) => QUALITIES.find((q) => q.id === x)?.label;

/** 흑백 필터 쪽은 글자가 뭉개지지 않게 화질을 골라도 이 아래로는 내리지 않는다 (흑백 쪽은 사진·도장을 살려 두므로 1비트로 줄이지는 않는다) */
export const BW_MIN_SIDE = 2000;
export const BW_MIN_Q = 0.9;

const KEY = 'os-export';
export const DEFAULT_OPTS: ExportOpts = { format: 'pdf', quality: 'high', paper: 'fit' };
export function loadExportOpts(): ExportOpts {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return {
      format: o.format === 'jpg' ? 'jpg' : 'pdf',
      quality: isQuality(o.quality) ? o.quality : 'high',
      paper: o.paper === 'a4' ? 'a4' : 'fit',
    };
  } catch { return DEFAULT_OPTS; }
}
export function saveExportOpts(o: ExportOpts) {
  try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* 이번 실행에만 */ }
}

/** 쪽 하나를 고른 화질의 JPEG로. 줄일 것이 없으면 다시 압축하지 않고 그대로 쓴다. */
export async function pageJpeg(p: Page, quality: Quality): Promise<Blob> {
  const spec = QUALITIES.find((x) => x.id === quality)!;
  const bw = p.filter === 'bw';
  const side = spec.side && bw ? Math.max(spec.side, BW_MIN_SIDE) : spec.side;
  const q = bw ? Math.max(spec.q, BW_MIN_Q) : spec.q;
  if (quality === 'high' || (bw && Math.max(p.width, p.height) <= side)) return p.image;
  const img = await loadImageFile(p.image);
  const out = await toJpeg(toCanvas(img, img.width, img.height, side), q);
  if ('close' in img) img.close();
  return out.size < p.image.size ? out : p.image;
}

/** 긴 변을 A4 긴 변(297mm = 842pt)에 맞춘다 (사진 비율 그대로) */
const LONG_SIDE_PT = 842;
const A4: [number, number] = [595.28, 841.89];

/** 쪽들로 PDF를 만든다. pdf-lib은 이때 처음 불러온다. 기본(고화질·사진 비율)은 보정된 JPEG를 다시 압축하지 않고 그대로 넣는다. */
export async function makePdf(pages: Page[], opts: Pick<ExportOpts, 'quality' | 'paper'> = DEFAULT_OPTS): Promise<Blob> {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setProducer('Open Scanner');
  for (const p of pages) {
    const img = await doc.embedJpg(await (await pageJpeg(p, opts.quality)).arrayBuffer());
    if (opts.paper === 'a4') {
      // 가로로 긴 쪽은 A4를 눕힌다. 비율은 그대로 두고 가운데에 놓는다
      const [W, H] = img.width > img.height ? [A4[1], A4[0]] : A4;
      const k = Math.min(W / img.width, H / img.height);
      const w = img.width * k, h = img.height * k;
      doc.addPage([W, H]).drawImage(img, { x: (W - w) / 2, y: (H - h) / 2, width: w, height: h });
    } else {
      const k = LONG_SIDE_PT / Math.max(img.width, img.height);
      const w = img.width * k, h = img.height * k;
      doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
    }
  }
  return new Blob([(await doc.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

/** 문서-01.jpg */
export const jpgName = (base: string, i: number) => `${base}-${String(i + 1).padStart(2, '0')}.jpg`;

/** 내보낼 내용(이름 없이). PDF 한 개 또는 쪽마다 JPEG. */
export async function exportBlobs(pages: Page[], opts: ExportOpts): Promise<Blob[]> {
  if (opts.format === 'pdf') return [await makePdf(pages, opts)];
  const out: Blob[] = [];
  for (const p of pages) out.push(await pageJpeg(p, opts.quality)); // 한 장씩: 큰 문서도 메모리에 그림을 여러 장 펼치지 않는다
  return out;
}

/** 이름을 붙인다: 문서.pdf 또는 문서-01.jpg … */
export const nameBlobs = (base: string, blobs: Blob[], format: Format) =>
  blobs.map((b, i) => (format === 'pdf'
    ? new File([b], `${base}.pdf`, { type: 'application/pdf' })
    : new File([b], jpgName(base, i), { type: 'image/jpeg' })));

/**
 * 화질별 예상 용량. 고화질은 정확(쪽 사진 그대로), 나머지는 앞쪽 몇 장을 실제로 줄여 본 비율로 어림한다.
 * ponytail: 표본 2장. 쪽마다 내용이 아주 다르면(흑백·사진 섞임) 어긋날 수 있다. 정확히 필요하면 전부 줄여 본다.
 */
export async function estimate(pages: Page[], format: Format): Promise<Record<Quality, number>> {
  const total = pages.reduce((n, p) => n + p.image.size, 0);
  const sample = pages.slice(0, 2);
  const base = sample.reduce((n, p) => n + p.image.size, 0) || 1;
  const overhead = format === 'pdf' ? 1500 + pages.length * 600 : 0;
  const r = {} as Record<Quality, number>;
  for (const { id } of QUALITIES) {
    let got = 0;
    for (const p of sample) got += (await pageJpeg(p, id)).size;
    r[id] = Math.round((total * got) / base) + overhead;
  }
  return r;
}
