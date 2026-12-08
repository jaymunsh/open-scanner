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
export function detectQuad(cv: CV, img: CV, loose = false, minArea = 0.15): Quad | null {
  const gray = new cv.Mat();
  const map = new cv.Mat();
  const kernel = cv.Mat.ones(3, 3, cv.CV_8U);
  const big = cv.Mat.ones(7, 7, cv.CV_8U);
  const total = img.cols * img.rows;
  let best: Quad | null = null;
  let bestArea = total * minArea; // 사진의 15% 미만은 문서로 보지 않는다 (평가에서는 SmartDoc처럼 작게 찍힌 문서를 위해 낮춘다)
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

export function polyArea(q: Point[]): number {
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
 * 휴대폰 1배 카메라의 초점거리(긴 변 대비). 35mm 환산 24~28mm ≈ 0.69~0.81. 보정 값을 바꾸려면 여기.
 * ponytail: 모든 카메라에 같은 값. 기기별로 많이 어긋나면 MediaStreamTrack 설정/EXIF로 기기별 값을 쓴다.
 */
export const FOCAL = 0.75;

/**
 * 찍힌 사각형에서 실제 종이의 가로/세로 비율을 추정한다.
 * Zhang & He, "Whiteboard scanning and image enhancement"(2007)의 식에서 주점은 사진 가운데,
 * 초점거리는 FOCAL로 둔다. 예전엔 초점거리도 사각형에서 추정했는데, 휴대폰을 앞뒤로만 기울여
 * 찍으면(가장 흔한 자세) 한쪽 소실점이 거의 무한대라 추정이 크게 흔들렸고, 범위를 벗어나면
 * 원근을 무시한 변 길이 비율로 떨어져 A4가 0.87처럼 납작해졌다.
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
  const f2 = (FOCAL * Math.max(imgW, imgH)) ** 2;
  const norm2 = (n: number[]) => ((n[0] - u0 * n[2]) ** 2 + (n[1] - v0 * n[2]) ** 2) / f2 + n[2] ** 2;
  const r = Math.sqrt(norm2(n2) / norm2(n3));
  if (Number.isFinite(r) && r > 0) return r;
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  return (dist(q[0], q[1]) + dist(q[3], q[2])) / (dist(q[0], q[3]) + dist(q[1], q[2]));
}

/** 흔한 용지 비율(짧은 변/긴 변): A4·A5·B5(≈A 계열과 같은 비율), Letter. 4% 안이면 그 비율로 맞춘다. */
const PAPER = [210 / 297, 216 / 279.4];
export function snapPaper(r: number): number {
  const s = r > 1 ? 1 / r : r;
  const best = PAPER.reduce((a, b) => (Math.abs(b / s - 1) < Math.abs(a / s - 1) ? b : a));
  const out = Math.abs(best / s - 1) < 0.04 ? best : s;
  return r > 1 ? 1 / out : out;
}

/** 찍을 때 안내용: 마주 보는 변 길이 차가 크면(비스듬히 찍음) true */
export function tooTilted(q: Quad): boolean {
  const d = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const r = (a: number, b: number) => Math.min(a, b) / Math.max(a, b);
  return Math.min(r(d(q[0], q[1]), d(q[3], q[2])), r(d(q[0], q[3]), d(q[1], q[2]))) < 0.85;
}

/**
 * 모서리 다듬기(원본 해상도). 작은 영상에서 찾은 사각형은 볼록 껍질을 근사한 것이라
 * 집게 쪽으로 끌리거나 몇 px씩 어긋난다. 각 변을 따라 수직 방향으로 "안쪽 밝음 → 바깥 어두움"
 * 계단이 가장 센 점을 모으고, RANSAC으로 직선을 맞춰(집게·그림자처럼 벗어난 점은 버린다)
 * 이웃한 두 변 직선의 교점을 모서리로 삼는다. 변을 못 맞추면 그 변은 원래대로 둔다.
 * 책(book)은 위아래 변이 휘어 있으므로, 위아래 변은 모서리 가까운 구간(변 길이의 3%~BOOK_SEG)만으로
 * 모서리마다 따로 직선을 맞춘다(휜 곡선의 모서리 쪽 접선). 양옆 변은 문서처럼 전체로 맞춘다.
 */
/** 책 위아래 변에서 모서리 접선을 맞출 구간 끝(변 길이 비율). 길수록 휜 곡선이 섞여 접선이 틀어진다(합성 책: 0.1→3px, 0.2→7px, 0.3→12px). */
const BOOK_SEG = 0.1;

export function refineQuad(cv: CV, src: CV, q: Quad, book = false, maxShift = Infinity): Quad {
  const gray = new cv.Mat();
  cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
  const W = gray.cols, H = gray.rows, px = gray.data as Uint8Array;
  try {
    const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
    const band = Math.max(8, 0.06 * Math.min(dist(q[0], q[1]), dist(q[1], q[2])));
    const step = Math.max(3, Math.round(band / 5)); // 계단 폭: 글자 획(가늘다)은 약하게, 종이 가장자리는 세게
    const at = (x: number, y: number) => {
      const xi = Math.round(x), yi = Math.round(y);
      return xi < 0 || yi < 0 || xi >= W || yi >= H ? NaN : px[yi * W + xi];
    };
    type Line = { p: Point; u: Point };
    /** 변 i(모서리 i → i+1)의 [f0, f1] 구간에서 가장자리 점을 모아 직선을 맞춘다 */
    const edgeLine = (i: number, f0: number, f1: number): Line => {
      const a = q[i], b = q[(i + 1) % 4], L = dist(a, b);
      const t = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
      const n = { x: t.y, y: -t.x }; // 바깥쪽 (모서리가 시계 방향)
      const pts: Point[] = [];
      const N = 60, R = Math.round(band) + step;
      for (let k = 0; k <= N; k++) {
        const f = f0 + (f1 - f0) * k / N;
        const c = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
        const v: number[] = [];
        for (let s = -R; s <= R; s++) {
          let sum = 0;
          for (let j = -2; j <= 2; j++) sum += at(c.x + s * n.x + j * t.x, c.y + s * n.y + j * t.y);
          v.push(sum / 5);
        }
        const pre = [0];
        for (const x of v) pre.push(pre[pre.length - 1] + x);
        let best = 20, bs = NaN; // 밝기 차 20 미만은 가장자리로 보지 않는다
        for (let i = step; i + step <= v.length; i++) {
          const g = (pre[i] - pre[i - step]) / step - (pre[i + step] - pre[i]) / step;
          if (g > best) { best = g; bs = i - R; }
        }
        if (Number.isFinite(bs) && Math.abs(bs) <= band) pts.push({ x: c.x + bs * n.x, y: c.y + bs * n.y });
      }
      return fitLine(pts, Math.max(1.5, band / 15), N * 0.35) ?? { p: a, u: t };
    };
    const full = [0, 1, 2, 3].map((i) => (book && i % 2 === 0 ? null : edgeLine(i, 0.08, 0.92)));
    // 모서리 i는 변 i-1의 끝과 변 i의 시작이 만나는 곳
    const before = (i: number) => full[(i + 3) % 4] ?? edgeLine((i + 3) % 4, 1 - BOOK_SEG, 0.97);
    const after = (i: number) => full[i] ?? edgeLine(i, 0.03, BOOK_SEG);
    const out = q.map((p0, i) => {
      const l1 = before(i), l2 = after(i);
      const den = l1.u.x * l2.u.y - l1.u.y * l2.u.x;
      if (Math.abs(den) < 1e-6) return p0;
      const s = ((l2.p.x - l1.p.x) * l2.u.y - (l2.p.y - l1.p.y) * l2.u.x) / den;
      const p = { x: l1.p.x + s * l1.u.x, y: l1.p.y + s * l1.u.y };
      return dist(p, p0) < Math.min(2 * band, maxShift) && p.x >= 0 && p.y >= 0 && p.x < W && p.y < H ? p : p0;
    });
    return out as Quad;
  } finally {
    gray.delete();
  }
}

/** RANSAC(모든 점 쌍을 후보로) → 들어맞는 점들로 최소제곱 직선. 들어맞는 점이 minIn보다 적으면 null. */
function fitLine(pts: Point[], tol: number, minIn: number): { p: Point; u: Point } | null {
  let bestIn: Point[] = [];
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const a = pts[i], b = pts[j], L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1) continue;
    const nx = (b.y - a.y) / L, ny = -(b.x - a.x) / L;
    const inl = pts.filter((p) => Math.abs((p.x - a.x) * nx + (p.y - a.y) * ny) < tol);
    if (inl.length > bestIn.length) bestIn = inl;
  }
  if (bestIn.length < minIn) return null;
  const mx = bestIn.reduce((s, p) => s + p.x, 0) / bestIn.length, my = bestIn.reduce((s, p) => s + p.y, 0) / bestIn.length;
  let a = 0, b = 0, c = 0;
  for (const p of bestIn) { a += (p.x - mx) ** 2; b += (p.x - mx) * (p.y - my); c += (p.y - my) ** 2; }
  const th = 0.5 * Math.atan2(2 * b, a - c);
  return { p: { x: mx, y: my }, u: { x: Math.cos(th), y: Math.sin(th) } };
}

/**
 * 펴진 페이지에 남은 글줄 기울기(도, 시계 방향 +). 줄인 흑백 이진 영상의 글자 점들을 ±5° 안에서 돌려 가며
 * 가로 투영이 가장 뾰족한 각을 고른다. 글줄이 없으면(투영이 고르면) null.
 */
export function textSkew(cv: CV, rgba: CV): number | null {
  const k = Math.min(1, 800 / Math.max(rgba.cols, rgba.rows));
  const small = new cv.Mat(), bin = new cv.Mat();
  try {
    cv.resize(rgba, small, new cv.Size(0, 0), k, k, cv.INTER_AREA);
    cv.cvtColor(small, small, cv.COLOR_RGBA2GRAY);
    cv.adaptiveThreshold(small, bin, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, 25, 15);
    const W = bin.cols, H = bin.rows, d = bin.data as Uint8Array;
    const xs: number[] = [], ys: number[] = [];
    const mx = Math.round(W * 0.05), my = Math.round(H * 0.05); // 가장자리 그림자·테두리는 뺀다
    for (let y = my; y < H - my; y++) for (let x = mx; x < W - mx; x++) if (d[y * W + x]) { xs.push(x - W / 2); ys.push(y - H / 2); }
    if (xs.length < W * H * 0.003) return null;
    const bins = Math.ceil(Math.hypot(W, H)) + 2;
    const hist = new Float64Array(bins);
    const score = (deg: number) => {
      const s = Math.sin(deg * Math.PI / 180), c = Math.cos(deg * Math.PI / 180);
      hist.fill(0);
      for (let i = 0; i < xs.length; i++) hist[Math.round(ys[i] * c - xs[i] * s + bins / 2)]++;
      let e = 0;
      for (const h of hist) e += h * h;
      return e;
    };
    let best = 0, bestS = -1;
    for (let a = -5; a <= 5.001; a += 0.1) { const s = score(a); if (s > bestS) { bestS = s; best = a; } }
    for (let a = best - 0.1; a <= best + 0.1; a += 0.02) { const s = score(a); if (s > bestS) { bestS = s; best = a; } }
    // 글줄이 있으면 맞는 각에서 투영이 뾰족하다: 3° 벗어난 각보다 확실히 커야 한다
    if (bestS < 1.3 * Math.max(score(best - 3), score(best + 3))) return null;
    return best;
  } finally {
    small.delete(); bin.delete();
  }
}

/** 남은 글줄 기울기를 재서 똑바로 돌린다. 기울기가 없거나 글줄이 없으면 그대로(null). 새 Mat은 호출한 쪽이 delete. */
export function deskew(cv: CV, m: CV): CV | null {
  const a = textSkew(cv, m);
  if (a === null || Math.abs(a) < 0.1) return null;
  const R = cv.getRotationMatrix2D(new cv.Point(m.cols / 2, m.rows / 2), a, 1);
  const out = new cv.Mat();
  cv.warpAffine(m, out, R, new cv.Size(m.cols, m.rows), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  R.delete();
  return out;
}

/** 원근 보정 결과 크기: 추정한 비율을 지키면서 사진에 찍힌 긴 변 길이만큼의 해상도를 쓴다. */
export function pageSize(q: Quad, imgW: number, imgH: number): { w: number; h: number } {
  const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
  const ratio = snapPaper(pageAspect(q, imgW, imgH));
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
