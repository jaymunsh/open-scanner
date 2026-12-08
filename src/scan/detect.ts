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

/**
 * 찍힌 사각형에서 실제 종이의 가로/세로 비율을 추정한다.
 * Zhang & He, "Whiteboard scanning and image enhancement"(2007)의 방법:
 * 주점을 사진 가운데로 두고 초점거리까지 함께 추정한다. 추정이 불안정하면
 * (종이를 거의 정면에서 찍었을 때) 원근이 없다고 보고 변 길이 비율을 쓴다.
 */
export function pageAspect(q: Quad, imgW: number, imgH: number): number {
  const u0 = imgW / 2, v0 = imgH / 2;
  const h = (p: Point) => [p.x, p.y, 1];
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // 논문 번호: m1 왼위, m2 오른위, m3 왼아래, m4 오른아래
  const [m1, m2, m4, m3] = q.map(h);
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const n2 = m2.map((v, i) => k2 * v - m1[i]);
  const n3 = m3.map((v, i) => k3 * v - m1[i]);
  const affine = Math.sqrt((n2[0] ** 2 + n2[1] ** 2) / (n3[0] ** 2 + n3[1] ** 2));
  if (Math.abs(n2[2]) < 1e-6 || Math.abs(n3[2]) < 1e-6) return affine;
  const f2 = -((n2[0] * n3[0] - (n2[0] * n3[2] + n2[2] * n3[0]) * u0 + n2[2] * n3[2] * u0 * u0)
    + (n2[1] * n3[1] - (n2[1] * n3[2] + n2[2] * n3[1]) * v0 + n2[2] * n3[2] * v0 * v0)) / (n2[2] * n3[2]);
  // 휴대폰 카메라의 초점거리는 대략 긴 변의 0.5~3배. 벗어나면 추정을 믿지 않는다.
  const side = Math.max(imgW, imgH);
  if (!(f2 > (0.3 * side) ** 2 && f2 < (5 * side) ** 2)) return affine;
  const norm2 = (n: number[]) => ((n[0] - u0 * n[2]) ** 2 + (n[1] - v0 * n[2]) ** 2) / f2 + n[2] ** 2;
  return Math.sqrt(norm2(n2) / norm2(n3));
}

/** 원근 보정 결과 크기: 추정한 비율을 지키면서 사진에 찍힌 긴 변 길이만큼의 해상도를 쓴다. */
export function pageSize(q: Quad, imgW: number, imgH: number): { w: number; h: number } {
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const ratio = pageAspect(q, imgW, imgH);
  const w0 = Math.max(dist(q[0], q[1]), dist(q[3], q[2]));
  const h0 = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  return w0 / ratio >= h0
    ? { w: Math.round(w0), h: Math.round(w0 / ratio) }
    : { w: Math.round(h0 * ratio), h: Math.round(h0) };
}

/** 원근 보정: 사각형을 반듯한 직사각형 canvas로 편다. */
export function warpQuad(cv: CV, src: HTMLCanvasElement, q: Quad): HTMLCanvasElement {
  const { w, h } = pageSize(q, src.width, src.height);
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

/** 문서를 못 찾았을 때 쓰는 기본 사각형: 가장자리에서 조금 안쪽 */
export function defaultQuad(w: number, h: number, inset = 0.08): Quad {
  const x = w * inset, y = h * inset;
  return [{ x, y }, { x: w - x, y }, { x: w - x, y: h - y }, { x, y: h - y }];
}
