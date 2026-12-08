// 찍은 문서의 품질 검사: 흔들림(초점 흐림)과 빛 반사. 실시간(작은 프레임)과 셔터(원본) 둘 다 쓴다.
import { pageSize, type Quad } from './detect';
import type { CV } from './opencv';

export type Warn = 'blur' | 'glare';

/** 화면에 내보낼 안내 문구. */
export const WARN_TEXT: Record<Warn, string> = {
  blur: '흔들렸어요, 다시 찍을까요?',
  glare: '빛 반사가 있어요, 각도를 바꿔 주세요',
};

/** 셔터 사진의 선명도가 이보다 낮으면 흔들림. 0(아주 흐림)~1(선명). tests/quality.spec.ts로 맞췄다. */
export const SHARP_MIN = 0.3;
/** 문서 안 하얗게 날아간 가장 큰 덩어리가 문서 넓이의 이 비율 이상이면 반사 */
export const GLARE_MIN = 0.01;

/**
 * 사각형 안의 문서를 긴 변 side px로 펴서 잰다.
 * - sharp: 다시 흐리기(re-blur, Crété-Roffet 2007 생각을 단순화) — 가로·세로 기울기(Sobel) 분산이 가우시안(σ=1.5)으로
 *   한 번 더 흐렸을 때 얼마나 줄어드는가의 작은 쪽. 선명한 사진은 많이 줄고(1에 가깝다) 이미 흐린 사진은 거의 그대로(0에 가깝다).
 *   한 방향으로만 끌린 손떨림도 잡으려고 두 방향 중 작은 값을 쓴다. 내용 양과는 거의 상관없다.
 *   사진이 side보다 작으면 키우지 않는다(키우면 흐리게 나온다).
 * - glare: 세 채널 모두 250 이상인 픽셀의 가장 큰 덩어리 / 문서 넓이. 절반 넘게 날아갔으면
 *   반사가 아니라 노출 과다로 보고 0.
 * ponytail: 고정 문턱값. 기기마다 많이 다르면 실시간 값의 최고치 대비 비율로 바꾼다(실시간은 이미 그렇게 쓴다).
 */
export function inspect(cv: CV, img: CV, q: Quad, side: number): { sharp: number; glare: number } {
  const { w: pw, h: ph } = pageSize(q, img.cols, img.rows);
  const k = Math.min(1, side / Math.max(pw, ph));
  const w = Math.max(16, Math.round(pw * k)), h = Math.max(16, Math.round(ph * k));
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, q.flatMap((p) => [p.x, p.y]));
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
  const M = cv.getPerspectiveTransform(from, to);
  const page = new cv.Mat(), gray = new cv.Mat(), lap = new cv.Mat(), soft = new cv.Mat();
  const mean = new cv.Mat(), std = new cv.Mat(), labels = new cv.Mat(), stats = new cv.Mat(), cents = new cv.Mat();
  let white: CV = null;
  try {
    // 가장자리 4%는 뺀다(배경·그림자가 섞인다)
    const mx = Math.round(w * 0.04), my = Math.round(h * 0.04);
    cv.warpPerspective(img, page, M, new cv.Size(w, h), cv.INTER_AREA, cv.BORDER_REPLICATE);
    const roi = page.roi(new cv.Rect(mx, my, w - 2 * mx, h - 2 * my));
    cv.cvtColor(roi, gray, cv.COLOR_RGBA2GRAY);
    const gradVar = (m: CV, dx: number) => { cv.Sobel(m, lap, cv.CV_32F, dx, 1 - dx); cv.meanStdDev(lap, mean, std); return std.data64F[0] ** 2; };
    cv.GaussianBlur(gray, soft, new cv.Size(0, 0), 1.5);
    const sharp = Math.min(...[0, 1].map((dx) => { const v1 = gradVar(gray, dx); return v1 > 1 ? Math.max(0, 1 - gradVar(soft, dx) / v1) : 0; }));

    const total = gray.rows * gray.cols;
    let glare = 0;
    {
      const rw = w - 2 * mx, rh = h - 2 * my, d = page.data as Uint8Array, mask = new Uint8Array(rw * rh);
      for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
        const o = ((y + my) * w + x + mx) * 4;
        if (d[o] >= 250 && d[o + 1] >= 250 && d[o + 2] >= 250) mask[y * rw + x] = 255;
      }
      white = cv.matFromArray(rh, rw, cv.CV_8U, mask);
      const n = cv.connectedComponentsWithStats(white, labels, stats, cents, 8);
      let big = 0;
      for (let i = 1; i < n; i++) big = Math.max(big, stats.intAt(i, cv.CC_STAT_AREA));
      glare = big / total > 0.5 ? 0 : big / total;
    }
    roi.delete();
    return { sharp, glare };
  } finally {
    [from, to, M, page, gray, lap, soft, mean, std, white, labels, stats, cents].forEach((m) => m?.delete());
  }
}
