import type { Page } from './store';

/** 긴 변을 A4 긴 변(297mm = 842pt)에 맞춘다. 사진 비율은 그대로, A4로 편 페이지는 정확히 A4. */
const LONG_SIDE_PT = 842;

/** 보정된 JPEG를 다시 압축하지 않고 그대로 넣는다. pdf-lib은 이때 처음 불러온다. */
export async function makePdf(pages: Page[]): Promise<Blob> {
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setProducer('Open Scanner');
  for (const p of pages) {
    const img = await doc.embedJpg(await p.image.arrayBuffer());
    const k = LONG_SIDE_PT / Math.max(img.width, img.height);
    const w = img.width * k, h = img.height * k;
    doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
  return new Blob([(await doc.save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}
