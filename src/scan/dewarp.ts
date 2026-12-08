// 휜 페이지 펴기: page-dewarp(Matt Zucker, MIT, https://github.com/mzucker/page_dewarp) 알고리즘을
// OpenCV.js로 옮겼다. 글줄을 찾아 → 페이지를 "가로 방향 3차 곡선으로 휜 종이"로 보고 →
// 카메라 자세·곡률·글줄 위치를 최적화해 → 평평하게 다시 그린다.
// 원본과 다른 점: scipy Powell 대신 희소 구조를 쓰는 Levenberg-Marquardt(수십 배 빠름),
// 글줄 방향 부호를 맞춘 뒤 평균, 결과가 이상하면 실패로 돌려준다.
import type { CV } from './opencv';

const PAGE_MARGIN_X = 50;
const PAGE_MARGIN_Y = 20;
const SCREEN_MAX_W = 1280;
const SCREEN_MAX_H = 700;
const ADAPTIVE_WINSZ = 55;
const TEXT_MIN_WIDTH = 15;
const TEXT_MIN_HEIGHT = 2;
const TEXT_MIN_ASPECT = 1.5;
const TEXT_MAX_THICKNESS = 10;
const EDGE_MAX_OVERLAP = 1.0;
const EDGE_MAX_LENGTH = 100.0;
const EDGE_ANGLE_COST = 10.0;
const EDGE_MAX_ANGLE = 7.5;
const SPAN_MIN_WIDTH = 30;
const SPAN_PX_PER_STEP = 20;
const FOCAL_LENGTH = 1.2;
const REMAP_DECIMATE = 16;

type V2 = [number, number];

type ContourInfo = {
  rect: { x: number; y: number; width: number; height: number };
  mask: Uint8Array; // rect 크기의 꽉 찬 윤곽 (0/1)
  center: V2;
  tangent: V2;
  angle: number;
  lx: V2; // 접선 방향 투영 범위
  point0: V2;
  point1: V2;
  pred: ContourInfo | null;
  succ: ContourInfo | null;
};

export type DewarpResult = { mat: CV; ms: number } | { fail: string; ms: number };

const dot = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];
const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const angleDist = (b: number, a: number) => {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d);
};

/** 2×2 대칭 행렬 [[a,b],[b,c]]의 큰 고유값 방향 (x ≥ 0이 되게) */
function principalAxis(a: number, b: number, c: number): V2 {
  const th = 0.5 * Math.atan2(2 * b, a - c);
  const v: V2 = [Math.cos(th), Math.sin(th)];
  return v[0] < 0 ? [-v[0], -v[1]] : v;
}

/** 작업용 축소: 원본처럼 정수 배율로 줄인다(상수들이 이 크기에 맞춰져 있다). */
function workScale(w: number, h: number) {
  return Math.ceil(Math.max(w / SCREEN_MAX_W, h / SCREEN_MAX_H, 1));
}

function textContours(cv: CV, small: CV): ContourInfo[] {
  const W = small.cols, H = small.rows;
  const gray = new cv.Mat();
  const mask = new cv.Mat();
  const contours = new cv.MatVector();
  const hier = new cv.Mat();
  const k1 = cv.Mat.ones(1, 9, cv.CV_8U);
  const k2 = cv.Mat.ones(3, 1, cv.CV_8U);
  const out: ContourInfo[] = [];
  try {
    cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
    cv.adaptiveThreshold(gray, mask, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, ADAPTIVE_WINSZ, 25);
    cv.dilate(mask, mask, k1);
    cv.erode(mask, mask, k2);
    // 페이지 가장자리(여백)는 버린다
    const d = mask.data;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x < PAGE_MARGIN_X || x >= W - PAGE_MARGIN_X || y < PAGE_MARGIN_Y || y >= H - PAGE_MARGIN_Y) d[y * W + x] = 0;
      }
    }
    cv.findContours(mask, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const rect = cv.boundingRect(c);
      if (rect.width < TEXT_MIN_WIDTH || rect.height < TEXT_MIN_HEIGHT || rect.width < TEXT_MIN_ASPECT * rect.height) { c.delete(); continue; }
      const tight = cv.Mat.zeros(rect.height, rect.width, cv.CV_8U);
      cv.drawContours(tight, contours, i, new cv.Scalar(1), -1, cv.LINE_8, hier, 0, new cv.Point(-rect.x, -rect.y));
      const tm = new Uint8Array(tight.data);
      tight.delete();
      let thick = 0;
      for (let x = 0; x < rect.width; x++) {
        let s = 0;
        for (let y = 0; y < rect.height; y++) s += tm[y * rect.width + x];
        if (s > thick) thick = s;
      }
      if (thick > TEXT_MAX_THICKNESS) { c.delete(); continue; }
      const m = cv.moments(c, false);
      if (!m.m00) { c.delete(); continue; }
      const center: V2 = [m.m10 / m.m00, m.m01 / m.m00];
      const tangent = principalAxis(m.mu20 / m.m00, m.mu11 / m.m00, m.mu02 / m.m00);
      const pts = c.data32S;
      let lo = Infinity, hi = -Infinity;
      for (let k = 0; k < pts.length; k += 2) {
        const t = dot(tangent, [pts[k] - center[0], pts[k + 1] - center[1]]);
        if (t < lo) lo = t;
        if (t > hi) hi = t;
      }
      c.delete();
      out.push({
        rect, mask: tm, center, tangent, angle: Math.atan2(tangent[1], tangent[0]), lx: [lo, hi],
        point0: [center[0] + tangent[0] * lo, center[1] + tangent[1] * lo],
        point1: [center[0] + tangent[0] * hi, center[1] + tangent[1] * hi],
        pred: null, succ: null,
      });
    }
    return out;
  } finally {
    [gray, mask, contours, hier, k1, k2].forEach((x) => x.delete());
  }
}

function localOverlap(a: ContourInfo, b: ContourInfo) {
  const px = (p: V2) => dot(a.tangent, sub(p, a.center));
  const x0 = px(b.point0), x1 = px(b.point1);
  return Math.min(a.lx[1], x1) - Math.max(a.lx[0], x0);
}

/** 글자 덩어리들을 왼쪽→오른쪽으로 이어 글줄(span)을 만든다. */
function assembleSpans(list: ContourInfo[]): ContourInfo[][] {
  list.sort((a, b) => a.rect.y - b.rect.y);
  const edges: [number, ContourInfo, ContourInfo][] = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = 0; j < i; j++) {
      let a = list[i], b = list[j];
      if (a.point0[0] > b.point1[0]) [a, b] = [b, a];
      const overall = sub(b.center, a.center);
      const oa = Math.atan2(overall[1], overall[0]);
      const delta = Math.max(angleDist(a.angle, oa), angleDist(b.angle, oa)) * 180 / Math.PI;
      const overlap = Math.max(localOverlap(a, b), localOverlap(b, a));
      const dist = Math.hypot(...sub(b.point0, a.point1));
      if (dist > EDGE_MAX_LENGTH || overlap > EDGE_MAX_OVERLAP || delta > EDGE_MAX_ANGLE) continue;
      edges.push([dist + delta * EDGE_ANGLE_COST, a, b]);
    }
  }
  edges.sort((x, y) => x[0] - y[0]);
  for (const [, a, b] of edges) {
    if (!a.succ && !b.pred) { a.succ = b; b.pred = a; }
  }
  const spans: ContourInfo[][] = [];
  const left = new Set(list);
  for (const start of list) {
    if (!left.has(start)) continue;
    let c: ContourInfo | null = start;
    while (c.pred) c = c.pred;
    const span: ContourInfo[] = [];
    let width = 0;
    for (; c; c = c.succ) { left.delete(c); span.push(c); width += c.lx[1] - c.lx[0]; }
    if (width > SPAN_MIN_WIDTH) spans.push(span);
  }
  return spans;
}

/** 각 글줄에서 20px마다 글자 세로 중심을 뽑는다 (작업 이미지 픽셀). */
function sampleSpans(spans: ContourInfo[][]): V2[][] {
  return spans.map((span) => {
    const pts: V2[] = [];
    for (const c of span) {
      const { width: w, height: h, x: x0, y: y0 } = c.rect;
      const start = Math.floor(((w - 1) % SPAN_PX_PER_STEP) / 2);
      for (let x = start; x < w; x += SPAN_PX_PER_STEP) {
        let s = 0, n = 0;
        for (let y = 0; y < h; y++) { const v = c.mask[y * w + x]; s += y * v; n += v; }
        if (n) pts.push([x + x0, s / n + y0]);
      }
    }
    return pts;
  });
}

/** 글줄 직선도: 각 글줄 점들을 직선으로 맞췄을 때 남는 오차(RMS, 작업 이미지 px). 평가용. */
export function lineDeviation(cv: CV, rgba: CV): { spans: number; rms: number } {
  const small = new cv.Mat();
  const s = workScale(rgba.cols, rgba.rows);
  cv.resize(rgba, small, new cv.Size(Math.round(rgba.cols / s), Math.round(rgba.rows / s)), 0, 0, cv.INTER_AREA);
  const spans = sampleSpans(assembleSpans(textContours(cv, small)));
  small.delete();
  let se = 0, n = 0;
  for (const p of spans) {
    if (p.length < 3) continue;
    const mx = p.reduce((a, q) => a + q[0], 0) / p.length, my = p.reduce((a, q) => a + q[1], 0) / p.length;
    let sxx = 0, sxy = 0;
    for (const q of p) { sxx += (q[0] - mx) ** 2; sxy += (q[0] - mx) * (q[1] - my); }
    const b = sxx ? sxy / sxx : 0;
    for (const q of p) { se += (q[1] - my - b * (q[0] - mx)) ** 2; n++; }
  }
  return { spans: spans.length, rms: n ? Math.sqrt(se / n) : NaN };
}

// ---------- 3D 모델 ----------

/** 회전 벡터 → 3×3 회전 행렬 (Rodrigues) */
function rodrigues(r: number[]): number[] {
  const th = Math.hypot(r[0], r[1], r[2]);
  if (th < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const [x, y, z] = [r[0] / th, r[1] / th, r[2] / th];
  const c = Math.cos(th), s = Math.sin(th), C = 1 - c;
  return [
    c + x * x * C, x * y * C - z * s, x * z * C + y * s,
    y * x * C + z * s, c + y * y * C, y * z * C - x * s,
    z * x * C - y * s, z * y * C + x * s, c + z * z * C,
  ];
}

/** 페이지 좌표 (x, y) → 정규화 이미지 좌표. z = 3차 곡선(x). g = [rvec 3, tvec 3, α, β] */
function project(g: ArrayLike<number>, xs: ArrayLike<number>, ys: ArrayLike<number>, out: Float64Array) {
  const R = rodrigues([g[0], g[1], g[2]]);
  const a = g[6], b = g[7];
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i], y = ys[i];
    const z = ((a + b) * x - (2 * a + b)) * x * x + a * x;
    const X = R[0] * x + R[1] * y + R[2] * z + g[3];
    const Y = R[3] * x + R[4] * y + R[5] * z + g[4];
    const Z = R[6] * x + R[7] * y + R[8] * z + g[5];
    out[2 * i] = FOCAL_LENGTH * X / Z;
    out[2 * i + 1] = FOCAL_LENGTH * Y / Z;
  }
}

/** 작은 연립방정식 (가우스 소거, 부분 피벗) */
function solveDense(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-300) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

/**
 * 재투영 오차 최소화 (Levenberg-Marquardt).
 * 변수: 전역 8개(카메라 자세 6 + 곡률 2), 글줄마다 y 1개, 점마다 x 1개.
 * 점 k의 오차는 전역 + 자기 글줄 y + 자기 x에만 의존 → 슈어 보수로 8×8만 푼다.
 * 점 0은 페이지 왼위 모서리 (x = y = 0 고정).
 */
function optimize(g: number[], ys: number[], xs: number[], spanOf: Int32Array, dst: Float64Array, iters = 60) {
  const N = xs.length + 1; // 0번 = 모서리
  const S = ys.length;
  const px = new Float64Array(N), py = new Float64Array(N);
  const fill = (yv: number[], xv: number[]) => {
    px[0] = 0; py[0] = 0;
    for (let k = 1; k < N; k++) { px[k] = xv[k - 1]; py[k] = yv[spanOf[k - 1]]; }
  };
  const proj = new Float64Array(2 * N);
  const cost = (gx: number[], yv: number[], xv: number[]) => {
    fill(yv, xv);
    project(gx, px, py, proj);
    let c = 0;
    for (let i = 0; i < 2 * N; i++) c += (proj[i] - dst[i]) ** 2;
    return c;
  };
  let cur = cost(g, ys, xs);
  const start = cur;
  let lambda = 1e-3;
  const h = 1e-6;
  const r = new Float64Array(2 * N);
  const Jg = Array.from({ length: 8 }, () => new Float64Array(2 * N));
  const jx = new Float64Array(2 * N), jy = new Float64Array(2 * N);
  const tmp = new Float64Array(2 * N);
  for (let it = 0; it < iters; it++) {
    fill(ys, xs);
    project(g, px, py, r);
    for (let i = 0; i < 2 * N; i++) r[i] -= dst[i];
    for (let j = 0; j < 8; j++) {
      const g2 = [...g]; g2[j] += h;
      project(g2, px, py, tmp);
      for (let i = 0; i < 2 * N; i++) Jg[j][i] = (tmp[i] - dst[i] - r[i]) / h;
    }
    // 모든 x를 한꺼번에 흔들어도 점마다 자기 x에만 의존하므로 편미분이 한 번에 나온다
    for (let k = 1; k < N; k++) px[k] += h;
    project(g, px, py, tmp);
    for (let i = 0; i < 2 * N; i++) jx[i] = (tmp[i] - dst[i] - r[i]) / h;
    for (let k = 1; k < N; k++) { px[k] -= h; py[k] += h; }
    project(g, px, py, tmp);
    for (let i = 0; i < 2 * N; i++) jy[i] = (tmp[i] - dst[i] - r[i]) / h;
    jx[0] = jx[1] = 0; jy[0] = jy[1] = 0; // 0번 점(모서리)은 x, y 변수가 없다

    // 정규방정식 조각
    const Hgg = Array.from({ length: 8 }, () => new Array(8).fill(0));
    const bg = new Array(8).fill(0);
    for (let k = 0; k < N; k++) {
      for (let a = 0; a < 8; a++) {
        const ga0 = Jg[a][2 * k], ga1 = Jg[a][2 * k + 1];
        bg[a] -= ga0 * r[2 * k] + ga1 * r[2 * k + 1];
        for (let b = a; b < 8; b++) Hgg[a][b] += ga0 * Jg[b][2 * k] + ga1 * Jg[b][2 * k + 1];
      }
    }
    for (let a = 0; a < 8; a++) for (let b = 0; b < a; b++) Hgg[a][b] = Hgg[b][a];
    const d = new Float64Array(N), c = new Float64Array(N), bx = new Float64Array(N);
    const Gx = Array.from({ length: N }, () => new Float64Array(8)); // 점 k: Jg^T jx
    const Gy = Array.from({ length: N }, () => new Float64Array(8)); // 점 k: Jg^T jy
    const A = new Float64Array(S), by = new Float64Array(S);
    for (let k = 1; k < N; k++) {
      const s = spanOf[k - 1];
      const x0 = jx[2 * k], x1 = jx[2 * k + 1], y0 = jy[2 * k], y1 = jy[2 * k + 1];
      d[k] = x0 * x0 + x1 * x1;
      c[k] = x0 * y0 + x1 * y1;
      A[s] += y0 * y0 + y1 * y1;
      bx[k] = -(x0 * r[2 * k] + x1 * r[2 * k + 1]);
      by[s] -= y0 * r[2 * k] + y1 * r[2 * k + 1];
      for (let a = 0; a < 8; a++) {
        Gx[k][a] = Jg[a][2 * k] * x0 + Jg[a][2 * k + 1] * x1;
        Gy[k][a] = Jg[a][2 * k] * y0 + Jg[a][2 * k + 1] * y1;
      }
    }
    // 감쇠 적용 (Marquardt)
    const damp = 1 + lambda;
    const Hd = Hgg.map((row, i) => row.map((v, j) => (i === j ? v * damp + 1e-12 : v)));
    const dd = d.map((v) => v * damp + 1e-12);
    const Ad = A.map((v) => v * damp + 1e-12);
    // 글줄마다 국소 블록 [[A, c^T],[c, diag(d)]] 의 역을 화살촉 공식으로
    const members: number[][] = Array.from({ length: S }, () => []);
    for (let k = 1; k < N; k++) members[spanOf[k - 1]].push(k);
    const solveLocal = (s: number, vy: number, vx: (k: number) => number) => {
      let denom = Ad[s], num = vy;
      for (const k of members[s]) { denom -= c[k] * c[k] / dd[k]; num -= c[k] * vx(k) / dd[k]; }
      const y = num / denom;
      return { y, x: (k: number) => (vx(k) - c[k] * y) / dd[k] };
    };
    const Sg = Hd.map((row) => [...row]);
    const rhs = [...bg];
    for (let s = 0; s < S; s++) {
      // L^-1 b_l
      const lb = solveLocal(s, by[s], (k) => bx[k]);
      for (let a = 0; a < 8; a++) {
        // Hgl · (L^-1 b_l)
        let gyS = 0;
        for (const k of members[s]) gyS += Gy[k][a];
        let v = gyS * lb.y;
        for (const k of members[s]) v += Gx[k][a] * lb.x(k);
        rhs[a] -= v;
      }
      // Hgl · L^-1 · Hlg (열마다)
      const cols = [];
      for (let b = 0; b < 8; b++) {
        let gyS = 0;
        for (const k of members[s]) gyS += Gy[k][b];
        cols.push(solveLocal(s, gyS, (k) => Gx[k][b]));
      }
      for (let a = 0; a < 8; a++) {
        let gyS = 0;
        for (const k of members[s]) gyS += Gy[k][a];
        for (let b = 0; b < 8; b++) {
          let v = gyS * cols[b].y;
          for (const k of members[s]) v += Gx[k][a] * cols[b].x(k);
          Sg[a][b] -= v;
        }
      }
    }
    const dg = solveDense(Sg, rhs);
    if (!dg) break;
    const g2 = g.map((v, i) => v + dg[i]);
    const ys2 = [...ys], xs2 = [...xs];
    for (let s = 0; s < S; s++) {
      let gyDg = 0;
      for (const k of members[s]) for (let a = 0; a < 8; a++) gyDg += Gy[k][a] * dg[a];
      const sol = solveLocal(s, by[s] - gyDg, (k) => {
        let v = bx[k];
        for (let a = 0; a < 8; a++) v -= Gx[k][a] * dg[a];
        return v;
      });
      ys2[s] += sol.y;
      for (const k of members[s]) xs2[k - 1] += sol.x(k);
    }
    const next = cost(g2, ys2, xs2);
    if (Number.isFinite(next) && next < cur) {
      const gain = (cur - next) / cur;
      g.splice(0, 8, ...g2); ys.splice(0, S, ...ys2); xs.splice(0, xs.length, ...xs2);
      cur = next;
      lambda = Math.max(lambda / 3, 1e-9);
      if (gain < 1e-7) break;
    } else {
      lambda *= 4;
      if (lambda > 1e8) break;
    }
  }
  return { start, end: cur };
}

/** 정규화 좌표 4점(모서리)으로 초기 자세: 평평한 페이지로 보고 solvePnP */
function initialPose(cv: CV, corners: V2[], w: number, h: number): number[] | null {
  const obj = cv.matFromArray(4, 3, cv.CV_64F, [0, 0, 0, w, 0, 0, w, h, 0, 0, h, 0]);
  const img = cv.matFromArray(4, 2, cv.CV_64F, corners.flat());
  const K = cv.matFromArray(3, 3, cv.CV_64F, [FOCAL_LENGTH, 0, 0, 0, FOCAL_LENGTH, 0, 0, 0, 1]);
  const dist = cv.Mat.zeros(5, 1, cv.CV_64F);
  const rvec = new cv.Mat(), tvec = new cv.Mat();
  try {
    if (!cv.solvePnP(obj, img, K, dist, rvec, tvec)) return null;
    return [...rvec.data64F, ...tvec.data64F];
  } finally {
    [obj, img, K, dist, rvec, tvec].forEach((m) => m.delete());
  }
}

/**
 * 휜 페이지를 편다. 입력: 원근 보정까지 끝난 한 페이지(RGBA Mat).
 * 성공하면 새 RGBA Mat(호출한 쪽이 delete), 실패하면 이유.
 */
export function dewarp(cv: CV, input: CV): DewarpResult {
  // page-dewarp는 사진 가장자리(여백)를 버린다. 우리 입력은 이미 페이지만 잘라 낸 것이라
  // 같은 크기의 테두리를 덧대야 본문 가장자리가 잘리지 않는다.
  // 테두리와 페이지 밖은 종이 평균색으로 채운다 (가장자리를 늘리면 줄무늬가 생긴다).
  const s = workScale(input.cols, input.rows);
  const paper = new cv.Scalar(...cv.mean(input));
  const page = new cv.Mat();
  cv.copyMakeBorder(input, page, PAGE_MARGIN_Y * s, PAGE_MARGIN_Y * s, PAGE_MARGIN_X * s, PAGE_MARGIN_X * s, cv.BORDER_CONSTANT, paper);
  try { return dewarpPadded(cv, page, paper); } finally { page.delete(); }
}

function dewarpPadded(cv: CV, page: CV, paper: CV): DewarpResult {
  const t0 = performance.now();
  const done = (r: { mat: CV } | { fail: string }): DewarpResult => ({ ...r, ms: performance.now() - t0 });
  const s = workScale(page.cols, page.rows);
  const small = new cv.Mat();
  cv.resize(page, small, new cv.Size(Math.round(page.cols / s), Math.round(page.rows / s)), 0, 0, cv.INTER_AREA);
  const W = small.cols, H = small.rows;
  let spans: V2[][];
  try {
    spans = sampleSpans(assembleSpans(textContours(cv, small))).filter((p) => p.length >= 2);
  } finally {
    small.delete();
  }
  const npts = spans.reduce((a, p) => a + p.length, 0);
  if (spans.length < 3 || npts < 20) return done({ fail: '글줄을 충분히 찾지 못했습니다' });

  // 픽셀 → 정규화 좌표 (긴 변이 -1..1)
  const scl = 2 / Math.max(W, H);
  const norm = (p: V2): V2 => [(p[0] - W / 2) * scl, (p[1] - H / 2) * scl];
  const nspans = spans.map((p) => p.map(norm));

  // 글줄 평균 방향 (길이 가중) → 페이지 가로축
  let ex = 0, ey = 0;
  for (const p of nspans) {
    const mx = p.reduce((a, q) => a + q[0], 0) / p.length, my = p.reduce((a, q) => a + q[1], 0) / p.length;
    let sxx = 0, sxy = 0, syy = 0;
    for (const q of p) { sxx += (q[0] - mx) ** 2; sxy += (q[0] - mx) * (q[1] - my); syy += (q[1] - my) ** 2; }
    const v = principalAxis(sxx, sxy, syy);
    const wgt = Math.hypot(...sub(p[p.length - 1], p[0]));
    ex += v[0] * wgt; ey += v[1] * wgt;
  }
  const xd: V2 = (() => { const n = Math.hypot(ex, ey); return [ex / n, ey / n]; })();
  const yd: V2 = [-xd[1], xd[0]];
  // 페이지 범위 = 여백 안쪽 사각형을 글줄 축에 투영
  const outline: V2[] = [[PAGE_MARGIN_X, PAGE_MARGIN_Y], [PAGE_MARGIN_X, H - PAGE_MARGIN_Y], [W - PAGE_MARGIN_X, H - PAGE_MARGIN_Y], [W - PAGE_MARGIN_X, PAGE_MARGIN_Y]].map((p) => norm(p as V2));
  const pxs = outline.map((p) => dot(p, xd)), pys = outline.map((p) => dot(p, yd));
  const px0 = Math.min(...pxs), px1 = Math.max(...pxs), py0 = Math.min(...pys), py1 = Math.max(...pys);
  const at = (x: number, y: number): V2 => [x * xd[0] + y * yd[0], x * xd[1] + y * yd[1]];
  const corners = [at(px0, py0), at(px1, py0), at(px1, py1), at(px0, py1)];
  const ys = nspans.map((p) => p.reduce((a, q) => a + dot(q, yd), 0) / p.length - py0);
  const xs: number[] = [];
  const spanOf = new Int32Array(npts);
  let k = 0;
  nspans.forEach((p, si) => p.forEach((q) => { xs.push(dot(q, xd) - px0); spanOf[k++] = si; }));

  const roughW = Math.hypot(...sub(corners[1], corners[0])), roughH = Math.hypot(...sub(corners[3], corners[0]));
  const pose = initialPose(cv, corners, roughW, roughH);
  if (!pose) return done({ fail: '초기 자세를 구하지 못했습니다' });
  const g = [...pose, 0, 0];
  const dst = new Float64Array(2 * (npts + 1));
  dst[0] = corners[0][0]; dst[1] = corners[0][1];
  k = 1;
  for (const p of nspans) for (const q of p) { dst[2 * k] = q[0]; dst[2 * k + 1] = q[1]; k++; }
  const { end } = optimize(g, ys, xs, spanOf, dst);
  const rmsPx = Math.sqrt(end / (npts + 1)) / scl;
  if (!Number.isFinite(rmsPx) || rmsPx > 3) return done({ fail: `글줄 모델이 맞지 않습니다 (오차 ${rmsPx.toFixed(1)}px)` });
  if (Math.abs(g[6]) > 1.5 || Math.abs(g[7]) > 1.5) return done({ fail: '곡률 추정이 비정상입니다' });

  // 페이지 크기: 오른아래 모서리가 그 자리에 투영되도록 (w, h)를 맞춘다 (2변수 뉴턴)
  let dims: V2 = [roughW, roughH];
  const pr = new Float64Array(2);
  const target = corners[2];
  for (let i = 0; i < 20; i++) {
    const f = (d: V2) => { project(g, [d[0]], [d[1]], pr); return [pr[0] - target[0], pr[1] - target[1]]; };
    const f0 = f(dims);
    const e = 1e-6;
    const fx = f([dims[0] + e, dims[1]]), fy = f([dims[0], dims[1] + e]);
    const J = [[(fx[0] - f0[0]) / e, (fy[0] - f0[0]) / e], [(fx[1] - f0[1]) / e, (fy[1] - f0[1]) / e]];
    const step = solveDense(J, [-f0[0], -f0[1]]);
    if (!step) break;
    dims = [dims[0] + step[0], dims[1] + step[1]];
    if (Math.hypot(step[0], step[1]) < 1e-9) break;
  }
  if (!(dims[0] > 0 && dims[1] > 0)) return done({ fail: '페이지 크기를 구하지 못했습니다' });
  const aspectIn = page.cols / page.rows, aspectOut = dims[0] / dims[1];
  if (aspectOut / aspectIn > 1.6 || aspectIn / aspectOut > 1.6) return done({ fail: '펴진 비율이 비정상입니다' });

  // 다시 그리기: 출력 격자(16px 간격)를 원본에 투영해 remap 지도를 만든다
  const round16 = (v: number) => Math.max(REMAP_DECIMATE, Math.round(v / REMAP_DECIMATE) * REMAP_DECIMATE);
  const outH = round16(0.5 * dims[1] * Math.max(page.cols, page.rows));
  const outW = round16(outH * dims[0] / dims[1]);
  const gw = outW / REMAP_DECIMATE, gh = outH / REMAP_DECIMATE;
  const gx = new Float64Array(gw * gh), gy = new Float64Array(gw * gh);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    gx[j * gw + i] = dims[0] * i / (gw - 1);
    gy[j * gw + i] = dims[1] * j / (gh - 1);
  }
  const ip = new Float64Array(2 * gw * gh);
  project(g, gx, gy, ip);
  const half = Math.max(page.cols, page.rows) / 2;
  const mapX = new cv.Mat(gh, gw, cv.CV_32F), mapY = new cv.Mat(gh, gw, cv.CV_32F);
  for (let i = 0; i < gw * gh; i++) {
    mapX.data32F[i] = ip[2 * i] * half + page.cols / 2;
    mapY.data32F[i] = ip[2 * i + 1] * half + page.rows / 2;
  }
  const bigX = new cv.Mat(), bigY = new cv.Mat(), out = new cv.Mat();
  try {
    cv.resize(mapX, bigX, new cv.Size(outW, outH), 0, 0, cv.INTER_CUBIC);
    cv.resize(mapY, bigY, new cv.Size(outW, outH), 0, 0, cv.INTER_CUBIC);
    cv.remap(page, out, bigX, bigY, cv.INTER_LINEAR, cv.BORDER_CONSTANT, paper);
    return done({ mat: out });
  } catch (e) {
    out.delete();
    throw e;
  } finally {
    [mapX, mapY, bigX, bigY].forEach((m) => m.delete());
  }
}

