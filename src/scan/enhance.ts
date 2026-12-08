import type { CV } from './opencv';

export type Filter = 'sharp' | 'bw' | 'gray' | 'original';
export const FILTERS: { id: Filter; label: string }[] = [
  { id: 'sharp', label: '선명' },
  { id: 'bw', label: '흑백' },
  { id: 'gray', label: '회색조' },
  { id: 'original', label: '원본' },
];
export const isFilter = (x: unknown): x is Filter => FILTERS.some((f) => f.id === x);

/** 긴 변 800px로 줄여 구한 조명과 영역. 모두 작은 크기(k배)이고 호출한 쪽이 delete한다. */
type Layout = {
  k: number;
  bg: CV; // 글자를 지운 흐린 배경(RGB): 나누면 종이가 고르게 하얘진다
  paper: CV; // 사진까지 지운 넓은 종이 밝기(RGB)
  photo: CV | null; // 사진·어두운 물건(집게) 같은 큰 연속 톤 영역 (0/255). 없으면 null
  ink: CV | null; // 도장·서명 같은 색 잉크 (0/255). 없으면 null
};

/**
 *  - bg: 굵은 제목 글자까지 덮는 팽창(긴 변의 2%) + 흐림. 나누면 그림자·조명 얼룩이 지워진다.
 *    다만 이보다 큰 사진도 '배경'이 되어 나누면 하얗게 날아간다. 그래서
 *  - paper: 긴 변의 12%로 팽창한 종이 밝기. bg가 이보다 20% 넘게 어둡거나 색조가 다른 곳이 사진·집게 같은 큰 물체다
 *    (안쪽은 윤곽으로 채운다). 사진에 붙일 때 쓰는 종이 밝기는 사진 밖 둘레에서 메운다.
 *  - 색이 진한 화소가 빽빽한 곳도 사진, 드문드문한 곳은 도장·서명(색 잉크)으로 본다.
 * ponytail: 경계가 뚜렷한 진한 그림자도 '사진'으로 잡혀 회색으로 남고, 밝은 하늘이 종이에 닿은 흑백 사진은 일부만 잡힌다.
 *   잦으면 질감(분산) 조건을 더한다.
 */
function layout(cv: CV, rgb: CV): Layout {
  const k = Math.min(1, 800 / Math.max(rgb.cols, rgb.rows));
  const ks = 2 * Math.round(Math.max(rgb.cols, rgb.rows) * k / 100) + 1;
  const rect = (n: number) => cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(n, n));
  const m: CV[] = [];
  const mat = () => { const x = new cv.Mat(); m.push(x); return x; };
  const small = mat(), tiny = mat(), tinyBg = mat(), near = mat(), w = mat(), num = mat(), den = mat(), hsv = mat(), sat = mat(), val = mat(), color = mat(), dense = mat();
  const bg = new cv.Mat(), paper = new cv.Mat(), photo = new cv.Mat(), ink = new cv.Mat();
  const kernels = [rect(ks), rect(2 * Math.round(Math.max(rgb.cols, rgb.rows) * k * 0.015) + 1), rect(2 * ks + 1)];
  try {
    cv.resize(rgb, small, new cv.Size(0, 0), k, k, cv.INTER_AREA);
    cv.dilate(small, bg, kernels[0]); // 밝은 종이가 어두운 글자를 덮는다
    // 넓은 종이 밝기: 4분의 1로 줄여 긴 변의 12%로 팽창 (집게·사진 테두리까지 덮는다, 완만한 그림자는 따라간다)
    cv.resize(bg, tinyBg, new cv.Size(0, 0), 0.25, 0.25, cv.INTER_AREA);
    cv.dilate(tinyBg, tiny, kernels[1]);
    cv.GaussianBlur(tiny, tiny, new cv.Size(0, 0), 4);
    cv.resize(tiny, paper, new cv.Size(bg.cols, bg.rows), 0, 0, cv.INTER_LINEAR);
    // 흐림은 4분의 1로 줄여서 (큰 가우시안은 느리다)
    cv.resize(bg, tiny, new cv.Size(0, 0), 0.25, 0.25, cv.INTER_AREA);
    cv.GaussianBlur(tiny, tiny, new cv.Size(0, 0), 2);
    cv.resize(tiny, bg, new cv.Size(bg.cols, bg.rows), 0, 0, cv.INTER_LINEAR);

    // 사진: 글자 지운 배경이 넓은 종이보다 20% 넘게 어둡거나, 종이와 색조가 다르다(채널별 비율이 10% 넘게 벌어진다).
    // 비율로 보므로 누런 조명·고른 그림자에는 안 걸리고, 연한 하늘색 같은 밝은 사진은 잡힌다.
    photo.create(bg.rows, bg.cols, cv.CV_8U);
    const B = bg.data, P = paper.data, O = photo.data;
    for (let i = 0, j = 0; i < O.length; i++, j += 3) {
      const r = B[j] / (P[j] + 1), g = B[j + 1] / (P[j + 1] + 1), b = B[j + 2] / (P[j + 2] + 1);
      O[i] = r + g + b < 2.4 || Math.max(r, g, b) - Math.min(r, g, b) > 0.1 ? 255 : 0;
    }
    // 색: 채도 높고 너무 어둡지 않은 화소. 창 안에 절반 넘게 있으면 사진, 아니면 색 잉크
    cv.cvtColor(small, hsv, cv.COLOR_RGB2HSV);
    const ch = new cv.MatVector();
    cv.split(hsv, ch);
    ch.get(1).copyTo(sat); ch.get(2).copyTo(val);
    for (let i = 0; i < 3; i++) ch.get(i).delete();
    ch.delete();
    cv.threshold(sat, sat, 70, 255, cv.THRESH_BINARY); cv.threshold(val, val, 60, 255, cv.THRESH_BINARY);
    cv.bitwise_and(sat, val, color);
    cv.blur(color, dense, new cv.Size(2 * ks + 1, 2 * ks + 1));
    cv.threshold(dense, dense, 127, 255, cv.THRESH_BINARY);
    cv.bitwise_or(photo, dense, photo);
    cv.morphologyEx(photo, photo, cv.MORPH_OPEN, kernels[2]); // 가는 것(글줄·괘선 그림자)은 뺀다
    cv.morphologyEx(photo, photo, cv.MORPH_CLOSE, kernels[2]);
    // 사진 안쪽은 넓은 종이 밝기도 사진을 따라가 어둡다고 안 잡힌다: 바깥 윤곽 안을 채운다
    const contours = new cv.MatVector(), hier = new cv.Mat();
    cv.findContours(photo, contours, hier, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
    cv.drawContours(photo, contours, -1, new cv.Scalar(255), cv.FILLED);
    contours.delete(); hier.delete();
    cv.dilate(photo, photo, kernels[2]); // 사진 테두리까지 넉넉히 (둘레 종이는 붙일 때 하얗게 된다)
    cv.dilate(photo, near, kernels[0]);
    cv.dilate(color, ink, kernels[0]);
    cv.subtract(ink, near, ink); // 사진 가장자리 색은 잉크가 아니다
    if (cv.countNonZero(photo)) {
      // 사진에 붙일 종이 밝기는 사진 밖 둘레에서 메운다: 사진을 뺀 가중 흐림(정규화 합성곱)을 긴 변 100px에서
      const kf = 100 / Math.max(bg.cols, bg.rows);
      const r = cv.boundingRect(photo);
      const sigma = Math.max(r.width, r.height) * kf / 2;
      cv.resize(paper, num, new cv.Size(0, 0), kf, kf, cv.INTER_AREA);
      cv.resize(photo, w, new cv.Size(num.cols, num.rows), 0, 0, cv.INTER_AREA);
      w.convertTo(w, cv.CV_32F, -1 / 255, 1); // 사진 밖 = 1
      cv.cvtColor(w, den, cv.COLOR_GRAY2RGB);
      num.convertTo(num, cv.CV_32F);
      cv.multiply(num, den, num);
      cv.GaussianBlur(num, num, new cv.Size(0, 0), sigma);
      cv.GaussianBlur(den, den, new cv.Size(0, 0), sigma);
      cv.divide(num, den, num);
      num.convertTo(num, cv.CV_8U);
      cv.resize(num, paper, new cv.Size(bg.cols, bg.rows), 0, 0, cv.INTER_LINEAR);
    }
    const some = (x: CV) => { if (cv.countNonZero(x)) return x; x.delete(); return null; };
    return { k, bg, paper, photo: some(photo), ink: some(ink) };
  } finally {
    [...m, ...kernels].forEach((x) => x.delete());
  }
}

/** 작은 지도를 원래 크기로 */
function upFull(cv: CV, small: CV, like: CV, interp: number): CV {
  const out = new cv.Mat();
  cv.resize(small, out, new cv.Size(like.cols, like.rows), 0, 0, interp);
  return out;
}
/** 작은 지도에서 원래 좌표 사각형 r에 해당하는 부분만 r 크기로 키운다 (부드러운 지도라 반 칸 어긋남은 티가 안 난다) */
function upRoi(cv: CV, small: CV, k: number, r: { x: number; y: number; width: number; height: number }): CV {
  const x0 = Math.floor(r.x * k), y0 = Math.floor(r.y * k);
  const x1 = Math.min(small.cols, Math.ceil((r.x + r.width) * k)), y1 = Math.min(small.rows, Math.ceil((r.y + r.height) * k));
  const part = small.roi(new cv.Rect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)));
  const out = new cv.Mat();
  cv.resize(part, out, new cv.Size(r.width, r.height), 0, 0, cv.INTER_LINEAR);
  part.delete();
  return out;
}

/** 0~255 → 0~255 표 (cv.LUT용) */
function lut(cv: CV, f: (v: number) => number): CV {
  const t = new cv.Mat(1, 256, cv.CV_8U);
  for (let v = 0; v < 256; v++) t.data[v] = Math.max(0, Math.min(255, Math.round(f(v))));
  return t;
}
/** 종이(밝은 쪽)는 흰색으로 날리고 글자는 진하게, 가운데는 부드럽게 */
const docCurve = (v: number) => 255 * Math.pow(Math.max(0, Math.min(1, (v - 25) / (215 - 25))), 1.5);
/** 사진: 톤은 그대로 두고 종이 밝기 근처(225 이상)만 흰색으로 */
const photoCurve = (v: number) => v * 255 / 225;

/**
 * 흑백(스캔본): 위치별 기준으로 가르되, 2배로 키운(보간) 회색에서 갈라 다시 줄인다.
 * 줄일 때 경계가 2×2 평균이 되어 글자 가장자리가 계단 없이 매끄럽다.
 *  - 평탄화로 종이는 255다. 기준 = min(주변 글자 최솟값 L과 종이의 한가운데, max(140, L + 40)):
 *    보통 글자는 140(흐린 가장자리의 중간쯤)에서 잘라 획 두께가 원본과 같고, 연한 글자(L이 높다)는 한가운데에서 자른다.
 *    (Sauvola는 글줄이 빽빽한 곳에서 기준이 종이 쪽으로 올라가 획이 굵어지고 '를'·'뺄'의 속이 메워졌다)
 *  - 주변에 글자가 없으면(L > 205) 128로 가른다.
 *  - 기준은 절반 크기에서 구한다(기준면은 부드러워 손해가 없다). 회색 - 기준 을 원래 크기에서 만들어 그것만 키운다.
 *  - 2배에서 3×3 중간값(대칭 다수결): 작은 잡티는 지워지고 반 픽셀쯤 끊긴 획은 이어지되, 획이 굵어지지 않는다.
 *  tests/filters.spec.ts가 9·10pt 획 많은 한글의 글자 화소 비율을 원본과 비교한다.
 */
function binarize(cv: CV, gray: CV): CV {
  const m: CV[] = [];
  const mat = () => { const x = new cv.Mat(); m.push(x); return x; };
  const half = mat(), lo = mat(), t = mat(), tFull = mat(), diff = mat(), up = mat();
  const win = 2 * Math.round(Math.max(gray.cols, gray.rows) * 0.003) + 1; // 절반 크기에서 약 11px (A4 300dpi 원래 크기로 22px)
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(win, win));
  try {
    cv.resize(gray, half, new cv.Size(0, 0), 0.5, 0.5, cv.INTER_AREA);
    cv.erode(half, lo, kernel);
    cv.blur(lo, lo, new cv.Size(win, win)); // 상자 경계가 기준면에 찍히지 않게
    const L = lo.data;
    t.create(half.rows, half.cols, cv.CV_8U);
    const T = t.data;
    for (let i = 0; i < T.length; i++) T[i] = L[i] > 205 ? 128 : Math.min((255 + L[i]) >> 1, Math.max(140, L[i] + 40));
    cv.resize(t, tFull, new cv.Size(gray.cols, gray.rows), 0, 0, cv.INTER_LINEAR);
    cv.addWeighted(gray, 1, tFull, -1, 128, diff); // 128 위면 종이, 아래면 글자
    cv.resize(diff, up, new cv.Size(gray.cols * 2, gray.rows * 2), 0, 0, cv.INTER_LINEAR);
    cv.threshold(up, up, 127, 255, cv.THRESH_BINARY_INV); // 글자 = 255
    cv.blur(up, up, new cv.Size(3, 3));
    cv.threshold(up, up, 141, 255, cv.THRESH_BINARY_INV); // 3×3 중간값: 9칸 중 5칸 이상 글자면 글자(0), 아니면 종이(255)
    const out = new cv.Mat();
    cv.resize(up, out, new cv.Size(gray.cols, gray.rows), 0, 0, cv.INTER_AREA);
    return out;
  } finally {
    [...m, kernel].forEach((x) => x.delete());
  }
}

/** mask 안을 src ÷ 작은 지도(map)로 dst에 덮어쓴다(src·map은 같은 채널 수, RGB면 dst는 RGBA여도 된다). curve가 있으면 거친다. */
function paste(cv: CV, dst: CV, src: CV, map: CV, k: number, mask: CV, curve?: CV) {
  const r = cv.boundingRect(mask);
  const a = src.roi(r), d = dst.roi(r), mk = mask.roi(r), p = upRoi(cv, map, k, r), tone = new cv.Mat();
  try {
    cv.divide(a, p, tone, 255);
    if (curve) cv.LUT(tone, curve, tone);
    if (d.channels() === 4) cv.cvtColor(tone, tone, cv.COLOR_RGB2RGBA);
    tone.copyTo(d, mk);
  } finally {
    [a, d, mk, p, tone].forEach((x) => x.delete());
  }
}

/** 원근 보정된 페이지(RGBA Mat)에 필터를 적용한 새 RGBA Mat을 돌려준다. 호출한 쪽이 delete한다. */
export function applyFilter(cv: CV, page: CV, filter: Filter): CV {
  const out = new cv.Mat();
  if (filter === 'original') { page.copyTo(out); return out; }
  const rgb = new cv.Mat();
  cv.cvtColor(page, rgb, cv.COLOR_RGBA2RGB);
  const L = layout(cv, rgb);
  const m: CV[] = [rgb, L.bg, L.paper];
  const mat = () => { const x = new cv.Mat(); m.push(x); return x; };
  // 마스크는 원래 크기로 (경계는 사진 둘레 종이라 계단이 보이지 않는다)
  const up = (x: CV | null) => { if (!x) return null; m.push(x); const u = upFull(cv, x, rgb, cv.INTER_NEAREST); m.push(u); return u; };
  const photo = up(L.photo), ink = up(L.ink);
  try {
    if (filter === 'sharp') {
      const flat = mat();
      const bg = upFull(cv, L.bg, rgb, cv.INTER_LINEAR);
      m.push(bg);
      cv.divide(rgb, bg, flat, 255); // 조명 평탄화
      if (photo) { const pc = lut(cv, photoCurve); m.push(pc); paste(cv, flat, rgb, L.paper, L.k, photo, pc); }
      cv.GaussianBlur(flat, flat, new cv.Size(3, 3), 0); // 가벼운 노이즈 제거
      // 언샤프 마스크: 원본 + (원본 - 흐린 것) × 0.8
      const blur = mat();
      const sigma = Math.max(1.5, Math.max(flat.cols, flat.rows) / 1500);
      cv.GaussianBlur(flat, blur, new cv.Size(0, 0), sigma);
      cv.addWeighted(flat, 1.8, blur, -0.8, 0, flat);
      cv.cvtColor(flat, out, cv.COLOR_RGB2RGBA);
      return out;
    }
    // 회색조·흑백은 회색 한 채널로 평탄화한다 (색 세 채널보다 빠르다)
    const gray = mat(), gray0 = mat(), bgS = mat(), paperG = mat();
    cv.cvtColor(rgb, gray0, cv.COLOR_RGB2GRAY);
    cv.cvtColor(L.bg, bgS, cv.COLOR_RGB2GRAY);
    cv.cvtColor(L.paper, paperG, cv.COLOR_RGB2GRAY);
    const bg = upFull(cv, bgS, gray0, cv.INTER_LINEAR);
    m.push(bg);
    cv.divide(gray0, bg, gray, 255);
    const curve = lut(cv, docCurve), pc = lut(cv, photoCurve);
    m.push(curve, pc);
    if (filter === 'gray') {
      const blur = mat(); // 카메라 흐림을 덜어 글자를 또렷하게 (언샤프)
      cv.blur(gray, blur, new cv.Size(5, 5)); // 상자 흐림: 이 빌드에서 가우시안보다 훨씬 빠르다
      cv.addWeighted(gray, 1.7, blur, -0.7, 0, gray);
      cv.LUT(gray, curve, gray);
      if (photo) paste(cv, gray, gray0, paperG, L.k, photo, pc);
      cv.cvtColor(gray, out, cv.COLOR_GRAY2RGBA);
      return out;
    }
    // 흑백: 글자는 매끈한 이진화, 사진은 회색 톤, 도장·서명은 색을 남긴다
    const bw = binarize(cv, gray);
    m.push(bw);
    if (photo) paste(cv, bw, gray0, paperG, L.k, photo, pc);
    cv.cvtColor(bw, out, cv.COLOR_GRAY2RGBA);
    if (ink) paste(cv, out, rgb, L.bg, L.k, ink, curve);
    return out;
  } finally {
    m.forEach((x) => x.delete());
  }
}
