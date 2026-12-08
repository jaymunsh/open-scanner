import type { CV } from './opencv';

export type Point = { x: number; y: number };
/** 네 모서리: 왼위, 오른위, 오른아래, 왼아래 순서 */
export type Quad = [Point, Point, Point, Point];

/** 짧은 변을 이 크기로 줄여서 인식한다. 작을수록 빠르고 거칠다. */
export const DETECT_SIZE = 320;

/**
 * 가장 큰 볼록 사각형 윤곽선을 문서로 본다. 좌표는 입력 canvas 기준.
 * 못 찾으면 null.
 */
export function detectQuad(cv: CV, src: HTMLCanvasElement): Quad | null {
  const img = cv.imread(src);
  const gray = new cv.Mat();
  const edges = new cv.Mat();
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  const kernel = cv.Mat.ones(3, 3, cv.CV_8U);
  try {
    cv.cvtColor(img, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    cv.Canny(gray, edges, 50, 150);
    cv.dilate(edges, edges, kernel);
    cv.findContours(edges, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    const minArea = src.width * src.height * 0.15;
    let best: Quad | null = null;
    let bestArea = minArea;
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const area = cv.contourArea(c);
      if (area > bestArea) {
        const approx = new cv.Mat();
        cv.approxPolyDP(c, approx, 0.02 * cv.arcLength(c, true), true);
        if (approx.rows === 4 && cv.isContourConvex(approx)) {
          const d = approx.data32S;
          best = orderQuad([0, 1, 2, 3].map((k) => ({ x: d[k * 2], y: d[k * 2 + 1] })));
          bestArea = area;
        }
        approx.delete();
      }
      c.delete();
    }
    return best;
  } finally {
    [img, gray, edges, contours, hierarchy, kernel].forEach((m) => m.delete());
  }
}

/** x+y 최소=왼위, 최대=오른아래, y-x 최소=오른위, 최대=왼아래 */
export function orderQuad(p: Point[]): Quad {
  const by = (f: (q: Point) => number) => [...p].sort((a, b) => f(a) - f(b));
  const s = by((q) => q.x + q.y);
  const d = by((q) => q.y - q.x);
  return [s[0], d[0], s[3], d[3]];
}

/** 원근 보정: 사각형을 반듯한 직사각형 canvas로 편다. */
export function warpQuad(cv: CV, src: HTMLCanvasElement, q: Quad): HTMLCanvasElement {
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const w = Math.round(Math.max(dist(q[0], q[1]), dist(q[3], q[2])));
  const h = Math.round(Math.max(dist(q[0], q[3]), dist(q[1], q[2])));
  const img = cv.imread(src);
  const out = new cv.Mat();
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, q.flatMap((p) => [p.x, p.y]));
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
  const M = cv.getPerspectiveTransform(from, to);
  try {
    cv.warpPerspective(img, out, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
    const canvas = document.createElement('canvas');
    cv.imshow(canvas, out);
    return canvas;
  } finally {
    [img, out, from, to, M].forEach((m) => m.delete());
  }
}
