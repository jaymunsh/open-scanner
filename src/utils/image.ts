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
