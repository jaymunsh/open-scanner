// izi-filter src/utils/image.ts에서 가져옴: EXIF 방향을 반영해 이미지 파일을 연다.
export async function loadImageFile(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image', premultiplyAlpha: 'none' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

type Source = CanvasImageSource & { width: number; height: number };

/** 긴 변이 maxSide 이하가 되게 줄여 canvas에 그린다. maxSide가 0이면 원본 크기. */
export function toCanvas(src: Source, w: number, h: number, maxSide = 0): HTMLCanvasElement {
  const k = maxSide ? Math.min(1, maxSide / Math.max(w, h)) : 1;
  const c = document.createElement('canvas');
  c.width = Math.round(w * k);
  c.height = Math.round(h * k);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export function toJpeg(c: HTMLCanvasElement, quality = 0.92): Promise<Blob> {
  return new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error('이미지 저장에 실패했습니다'))), 'image/jpeg', quality));
}

/** JPEG를 시계 방향으로 quarter×90° 돌린다 (검토 화면의 회전). */
export async function rotateJpeg(blob: Blob, quarter: number, quality = 0.92): Promise<Blob> {
  const q = ((quarter % 4) + 4) % 4;
  if (!q) return blob;
  const img = await loadImageFile(blob);
  const swap = q % 2 === 1;
  const c = document.createElement('canvas');
  c.width = swap ? img.height : img.width;
  c.height = swap ? img.width : img.height;
  const g = c.getContext('2d')!;
  g.translate(c.width / 2, c.height / 2);
  g.rotate((q * Math.PI) / 2);
  g.drawImage(img, -img.width / 2, -img.height / 2);
  if ('close' in img) img.close();
  return toJpeg(c, quality);
}
