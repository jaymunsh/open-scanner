/** 비디오에서 원본 해상도 프레임 n장을 연달아 받는다(겹쳐 찍기는 서로 다른 프레임이어야 한다). */
export async function grabFrames(v: HTMLVideoElement, n: number): Promise<ImageBitmap[]> {
  const out: ImageBitmap[] = [];
  for (let i = 0; i < n; i++) {
    if (i) await new Promise<void>((r) => ('requestVideoFrameCallback' in v ? v.requestVideoFrameCallback(() => r()) : setTimeout(r, 40)));
    out.push(await createImageBitmap(v));
  }
  return out;
}
