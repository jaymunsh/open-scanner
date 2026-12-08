import type { CV } from './opencv';

export type Point = { x: number; y: number };
/** 네 모서리: 왼위, 오른위, 오른아래, 왼아래 순서 */
export type Quad = [Point, Point, Point, Point];

/** 짧은 변을 이 크기로 줄여서 인식한다. 작을수록 빠르고 거칠다. */
export const DETECT_SIZE = 320;

/**
 * 가장 큰 볼록 사각형 윤곽선을 문서로 본다. 좌표는 입력 이미지 기준.
 * 못 찾으면 null. 입력은 작게 줄인 RGBA Mat (Worker에서도 돌도록 canvas를 쓰지 않는다).
 * 윤곽은 두 가지로 찾는다: Canny 가장자리, 그리고 밝은 종이 덩어리(Otsu 이진화).
 * 나무 무늬처럼 결이 많은 바닥은 가장자리가 종이 윤곽과 붙어 버리므로 이진화 쪽이 잡는다.
 * 집게처럼 윤곽 밖으로 튀어나온 것은 볼록 껍질을 거칠게 근사해 네 모서리로 줄인다.
 */
export function detectQuad(cv: CV, img: CV, loose = false): Quad | null {
  const gray = new cv.Mat();
  const map = new cv.Mat();
  const kernel = cv.Mat.ones(3, 3, cv.CV_8U);
  const big = cv.Mat.ones(7, 7, cv.CV_8U);
  const total = img.cols * img.rows;
  let best: Quad | null = null;
  let bestArea = total * 0.15;
  const scan = () => {
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    cv.findContours(map, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const area = cv.contourArea(c);
      if (area > bestArea) {
        const q = quadOf(cv, c, area, loose);
        const qa = q && polyArea(q);
        // 모서리가 사진 가장자리에 붙은 것은 거른다: 나뭇결 같은 바닥 무늬가 화면 끝까지 이어진 가짜이거나,
        // 문서가 화면 밖으로 나가 모서리를 알 수 없다.
        const inside = q?.every((p) => p.x > 2 && p.y > 2 && p.x < img.cols - 3 && p.y < img.rows - 3);
        if (q && inside && qa! > bestArea) { best = q; bestArea = qa!; }
      }
      c.delete();
    }
    contours.delete(); hierarchy.delete();
  };
  try {
    cv.cvtColor(img, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    cv.Canny(gray, map, 50, 150);
    cv.dilate(map, map, kernel);
    scan();
    cv.GaussianBlur(gray, gray, new cv.Size(9, 9), 0);
    cv.threshold(gray, map, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU);
    cv.morphologyEx(map, map, cv.MORPH_OPEN, big);
    cv.morphologyEx(map, map, cv.MORPH_CLOSE, big);
    scan();
    return best;
  } finally {
    [gray, map, kernel, big].forEach((m) => m.delete());
  }
}

/** 윤곽선 → 네 모서리. 볼록 껍질을 점점 거칠게 근사한다. 윤곽이 사각형을 거의 채워야 한다(결이 붙은 덩어리를 거른다). 책은 휜 변 때문에 덜 엄격하게. */
function quadOf(cv: CV, c: CV, area: number, loose: boolean): Quad | null {
  const hull = new cv.Mat();
  const approx = new cv.Mat();
  try {
    cv.convexHull(c, hull);
    const len = cv.arcLength(hull, true);
    for (let eps = 0.02; eps <= 0.1; eps += 0.01) {
      cv.approxPolyDP(hull, approx, eps * len, true);
      if (approx.rows < 4) return null;
      if (approx.rows === 4) {
        const d = approx.data32S;
        const q = orderQuad([0, 1, 2, 3].map((k) => ({ x: d[k * 2], y: d[k * 2 + 1] })));
        return area / polyArea(q) > (loose ? 0.75 : 0.85) ? q : null;
      }
    }
    return null;
  } finally {
    hull.delete(); approx.delete();
  }
}

function polyArea(q: Point[]): number {
  let s = 0;
  for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length]; s += a.x * b.y - b.x * a.y; }
  return Math.abs(s) / 2;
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

/** 원근 보정: 사각형을 반듯한 직사각형으로 편다. 새 Mat을 돌려주므로 호출한 쪽이 delete한다. */
export function warpQuad(cv: CV, src: CV, q: Quad): CV {
  const { w, h } = pageSize(q, src.cols, src.rows);
  const out = new cv.Mat();
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, q.flatMap((p) => [p.x, p.y]));
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
  const M = cv.getPerspectiveTransform(from, to);
  try {
    cv.warpPerspective(src, out, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
    return out;
  } finally {
    [from, to, M].forEach((m) => m.delete());
  }
}

/** 3×3 원근 변환을 점들에 적용 */
function mapPoints(cv: CV, M: CV, pts: Point[]): Point[] {
  const src = cv.matFromArray(pts.length, 1, cv.CV_32FC2, pts.flatMap((p) => [p.x, p.y]));
  const dst = new cv.Mat();
  cv.perspectiveTransform(src, dst, M);
  const out = pts.map((_, i) => ({ x: dst.data32F[2 * i], y: dst.data32F[2 * i + 1] }));
  [src, dst].forEach((m) => m.delete());
  return out;
}

export type Split = [Point, Point]; // 나누는 선: 위 끝, 아래 끝 (원본 좌표)

/**
 * 펼친 책에서 두 쪽을 나눌 선(책등)을 찾는다: 펴 놓은 사진의 가운데 35~65% 구간에서
 * 가장 어두운 세로줄(책등 그림자). 뚜렷하지 않으면 정가운데.
 */
export function findSplit(cv: CV, src: CV, q: Quad): Split {
  const { w, h } = pageSize(q, src.cols, src.rows);
  const ws = 400, hs = Math.max(40, Math.round(h * ws / w));
  const corners = (W: number, H: number) => [0, 0, W, 0, W, H, 0, H];
  const from = cv.matFromArray(4, 1, cv.CV_32FC2, q.flatMap((p) => [p.x, p.y]));
  const to = cv.matFromArray(4, 1, cv.CV_32FC2, corners(ws, hs));
  const M = cv.getPerspectiveTransform(from, to);
  const Minv = cv.getPerspectiveTransform(to, from);
  const small = new cv.Mat(), gray = new cv.Mat();
  try {
    cv.warpPerspective(src, small, M, new cv.Size(ws, hs), cv.INTER_AREA, cv.BORDER_REPLICATE);
    cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
    const col = new Float64Array(ws);
    const y0 = Math.round(hs * 0.1), y1 = Math.round(hs * 0.9);
    for (let y = y0; y < y1; y++) for (let x = 0; x < ws; x++) col[x] += gray.data[y * ws + x];
    const smooth = (x: number) => { let s = 0; for (let k = -4; k <= 4; k++) s += col[Math.min(ws - 1, Math.max(0, x + k))]; return s / 9 / (y1 - y0); };
    const band = [];
    for (let x = Math.round(ws * 0.35); x <= Math.round(ws * 0.65); x++) band.push({ x, v: smooth(x) });
    const min = band.reduce((a, b) => (b.v < a.v ? b : a));
    const median = [...band].sort((a, b) => a.v - b.v)[band.length >> 1].v;
    const x = median - min.v > 8 ? min.x : ws / 2;
    const [top, bottom] = mapPoints(cv, Minv, [{ x, y: 0 }, { x, y: hs }]);
    return [top, bottom];
  } finally {
    [from, to, M, Minv, small, gray].forEach((m) => m.delete());
  }
}

/** 나누는 선으로 펼친 두 쪽의 사각형을 만든다: [왼쪽, 오른쪽] */
export function splitQuad(q: Quad, s: Split): [Quad, Quad] {
  return [[q[0], s[0], s[1], q[3]], [s[0], q[1], q[2], s[1]]];
}

/** 문서를 못 찾았을 때 쓰는 기본 사각형: 가장자리에서 조금 안쪽 */
export function defaultQuad(w: number, h: number, inset = 0.08): Quad {
  const x = w * inset, y = h * inset;
  return [{ x, y }, { x: w - x, y }, { x: w - x, y: h - y }, { x, y: h - y }];
}
