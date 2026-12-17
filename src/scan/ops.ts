// 무거운 이미지 처리는 전부 여기서(보통 Worker 안에서 돈다): 실시간 인식, 겹쳐 찍기, 원근 보정, 필터, JPEG 인코딩.
// 화면 스레드는 프레임을 넘기고 결과만 받는다.
import { AI_PADS, aiDetect, aiRefineLimit, loadAI } from './ai';
import { DETECT_SIZE, deskew, detectQuad, findSplit, refineQuad, snapQuad, warpQuad, type Quad, type Split } from './detect';
import { dewarp, lineDeviation } from './dewarp';
import { applyFilter, type Filter } from './enhance';
import { loadOpenCV, type CV } from './opencv';
import { GLARE_MIN, inspect, SHARP_MIN, type Warn } from './quality';

let cv: CV;

/** 모서리를 찾은 방식: AI 모델(DocAligner) 또는 지금까지의 OpenCV 윤곽 방식 */
export type Engine = 'ai' | 'opencv';
/** 실시간 AI 인식이 이보다 오래 걸리면(최근 5번 중앙값) 느린 기기로 보고 실시간은 OpenCV로 바꾼다. 셔터·불러오기는 계속 AI. */
const SLOW_MS = 150;
const ai = { ok: false, slow: false, note: 'AI 불러오는 중' as string | null, times: [] as number[], pad: 0 };

/** 변 맞추기 점수가 이 이상이면 종이를 제대로 잡은 것으로 보고 더 찾지 않는다 */
const GOOD_SNAP = 0.6;
/** 두 사각형이 같은 곳인가: 네 모서리가 모두 영상 대각선의 3% 안 */
const agree = (a: Quad, b: Quad, m: CV) => a.every((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y) < 0.03 * Math.hypot(m.cols, m.rows));

/**
 * AI로 먼저 찾고, 못 찾거나 AI를 쓸 수 없으면 OpenCV 방식으로.
 * 문서 모드는 찾은 변을 가까운 종이 경계에 붙이고(snapQuad: 은색 노트북 위 흰 종이처럼 겹친 사각형에서 바깥 테두리로 끌린 변을 안쪽 종이로)
 * 종이가 화면을 크게 채우면 AI가 못 찾거나 엉뚱한 모서리를 내므로 둘레를 늘여(AI_PADS) 다시 본다.
 * 셔터: 못 찾으면 다음 늘이기로. 찾았는데 변 맞추기 점수(네 변이 종이 경계다운지)가 낮으면 한 번 더 늘여 보고, 두 결과가 다르면 점수가 높은 쪽.
 * 실시간: 프레임 시간을 늘리지 않게 한 프레임에 한 번만 보고, 못 찾으면 다음 프레임은 다음 늘이기로.
 * 책 모드는 예전과 같다(휜 변은 곧은 경계에 붙이지 않는다).
 */
async function detect(m: CV, book: boolean, live: boolean, minArea = 0.15): Promise<{ quad: Quad | null; engine: Engine }> {
  if (!live || (ai.ok && !ai.slow)) {
    const t = performance.now();
    const pads = book ? [0] : live ? [AI_PADS[ai.pad]] : AI_PADS;
    let best: { quad: Quad; score: number } | null = null;
    for (const pad of pads) {
      const r = await aiDetect(cv, m, minArea, pad).catch(() => null);
      if (!r) continue;
      const c = book ? { quad: r.quad, score: 1 } : snapQuad(cv, m, r.quad, r.scores);
      if (!best) { best = c; if (c.score >= GOOD_SNAP) break; continue; }
      // 두 번째 후보: 처음 것과 같은 곳이면 처음 것(늘이지 않은 쪽이 더 정확하다), 다르면 종이 경계다운 쪽
      if (!agree(best.quad, c.quad, m) && c.score > best.score) best = c;
      break;
    }
    if (live) {
      ai.times = [...ai.times.slice(-4), performance.now() - t];
      const med = [...ai.times].sort((a, b) => a - b)[ai.times.length >> 1];
      if (ai.times.length >= 5 && med > SLOW_MS) { ai.slow = true; ai.note = `느린 기기(AI ${Math.round(med)}ms): OpenCV로 인식`; }
      if (!best) ai.pad = (ai.pad + 1) % AI_PADS.length; // 못 찾으면 다음 프레임은 다음 늘이기로, 찾으면 그대로
    }
    if (best) return { quad: best.quad, engine: 'ai' };
  }
  const q = detectQuad(cv, m, book, minArea);
  return { quad: q && (book ? q : snapQuad(cv, m, q).quad), engine: 'opencv' };
}

function bitmapToMat(b: ImageBitmap): CV {
  const c = new OffscreenCanvas(b.width, b.height);
  const g = c.getContext('2d')!;
  g.drawImage(b, 0, 0);
  b.close();
  return cv.matFromImageData(g.getImageData(0, 0, c.width, c.height));
}

async function decode(blob: Blob): Promise<CV> {
  return bitmapToMat(await createImageBitmap(blob, { imageOrientation: 'from-image' }));
}

/** RGBA Mat → JPEG. maxSide를 주면 줄여서 (썸네일). */
async function encode(m: CV, quality: number, maxSide = 0): Promise<Blob> {
  let src = m;
  const k = maxSide ? Math.min(1, maxSide / Math.max(m.cols, m.rows)) : 1;
  if (k < 1) { src = new cv.Mat(); cv.resize(m, src, new cv.Size(0, 0), k, k, cv.INTER_AREA); }
  try {
    const c = new OffscreenCanvas(src.cols, src.rows);
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(src.data), src.cols, src.rows), 0, 0);
    return await c.convertToBlob({ type: 'image/jpeg', quality });
  } finally {
    if (src !== m) src.delete();
  }
}

/** 원본 해상도 Mat에서 문서(책이면 펼친 두 쪽 전체)를 찾아 원본 좌표로 돌려준다. 모서리는 원본에서 RANSAC으로 다듬는다. */
async function find(m: CV, book: boolean, minArea?: number): Promise<{ quad: Quad | null; split: Split | null; engine: Engine }> {
  const k = DETECT_SIZE / Math.min(m.cols, m.rows);
  const small = new cv.Mat();
  try {
    cv.resize(m, small, new cv.Size(0, 0), k, k, cv.INTER_AREA);
    const { quad: q, engine } = await detect(small, book, false, minArea);
    const coarse = q && (q.map((p) => ({ x: p.x / k, y: p.y / k })) as Quad);
    const quad = coarse && refineQuad(cv, m, coarse, book, engine === 'ai' ? aiRefineLimit(m.cols, m.rows) : Infinity);
    return { quad, split: book && quad ? findSplit(cv, m, quad) : null, engine };
  } finally {
    small.delete();
  }
}

/** 셔터 사진 검사: 흔들림이 반사보다 먼저 */
function warnOf(m: CV, quad: Quad | null): Warn | null {
  if (!quad) return null;
  const { sharp, glare } = inspect(cv, m, quad, 1200);
  return sharp < SHARP_MIN ? 'blur' : glare >= GLARE_MIN ? 'glare' : null;
}

/**
 * 겹쳐 찍기: 첫 장 기준으로 나머지를 ECC(이동·회전)로 맞춘 뒤 평균한다.
 * 정렬이 안 되거나 많이 어긋난 장은 버린다. 다 버리면 첫 장만 쓴다.
 * ponytail: ECC만 쓴다. 손떨림이 커서 자주 실패하면 특징점(ORB + 호모그래피)을 추가.
 */
function stack(frames: CV[]): { mat: CV; used: number } {
  const [ref, ...rest] = frames;
  const k = Math.min(1, 1000 / Math.max(ref.cols, ref.rows)); // 정렬은 줄여서 계산
  const smallGray = (m: CV) => {
    const g = new cv.Mat();
    cv.cvtColor(m, g, cv.COLOR_RGBA2GRAY);
    cv.resize(g, g, new cv.Size(0, 0), k, k, cv.INTER_AREA);
    return g;
  };
  const refSmall = smallGray(ref);
  const out = ref.clone();
  const aligned = new cv.Mat();
  // OpenCV.js에서는 상수 이름이 TermCriteria_COUNT/EPS다 (TERM_CRITERIA_*는 없다).
  const criteria = new cv.TermCriteria(cv.TermCriteria_COUNT + cv.TermCriteria_EPS, 50, 1e-4);
  const noMask = new cv.Mat();
  let used = 1;
  for (const m of rest) {
    const s = smallGray(m);
    const warp = cv.Mat.eye(2, 3, cv.CV_32F);
    try {
      const cc = cv.findTransformECC(refSmall, s, warp, cv.MOTION_EUCLIDEAN, criteria, noMask, 5);
      const d = warp.data32F;
      const shift = Math.hypot(d[2], d[5]) / Math.hypot(s.cols, s.rows);
      if (!(cc > 0.9 && shift < 0.05)) continue;
      d[2] /= k; d[5] /= k; // 이동량을 원본 해상도로
      cv.warpAffine(m, aligned, warp, new cv.Size(ref.cols, ref.rows), cv.INTER_LINEAR | cv.WARP_INVERSE_MAP, cv.BORDER_REPLICATE);
      used++;
      cv.addWeighted(out, (used - 1) / used, aligned, 1 / used, 0, out); // 누적 평균
    } catch {
      /* 수렴 실패: 이 장은 버린다 */
    } finally {
      s.delete(); warp.delete();
    }
  }
  [refSmall, aligned, noMask].forEach((m) => m.delete());
  return { mat: out, used };
}

const ops = {
  ready: async () => true,
  /** 실시간 AI 상태: 쓰는 중이면 null, 아니면 이유(불러오는 중·실패·느린 기기) */
  aiNote: async () => ai.note,
  /**
   * 실시간 인식: 작게 줄인 프레임. sharp는 선명도(0~1, 같은 장면에서 비교용), glare는 문서 안 빛 반사.
   */
  live: async (img: ImageData, book: boolean) => {
    const m = cv.matFromImageData(img);
    try {
      const engine: Engine = ai.ok && !ai.slow ? 'ai' : 'opencv'; // 지금 실시간에 쓰는 방식 (AI가 못 찾은 프레임은 OpenCV로도 찾아 본다)
      const { quad } = await detect(m, book, true);
      const q = quad && inspect(cv, m, quad, DETECT_SIZE);
      return { quad, engine, sharp: q ? q.sharp : 0, glare: !!q && q.glare >= GLARE_MIN };
    } finally { m.delete(); }
  },
  /** 셔터: 프레임 1장(또는 겹쳐 찍기 여러 장) → 원본 JPEG + 찾은 사각형 */
  capture: async (frames: ImageBitmap[], book: boolean) => {
    const mats = frames.map(bitmapToMat);
    const { mat, used } = mats.length > 1 ? stack(mats) : { mat: mats[0], used: 1 };
    try {
      const found = await find(mat, book);
      return { original: await encode(mat, 0.92), width: mat.cols, height: mat.rows, ...found, warn: warnOf(mat, found.quad), used, total: mats.length };
    } finally {
      new Set([mat, ...mats]).forEach((m) => m.delete());
    }
  },
  /** 불러온 사진: 크기와 찾은 사각형. minArea는 평가용(SmartDoc처럼 작게 찍힌 문서) */
  find: async (blob: Blob, book: boolean, minArea?: number) => {
    const m = await decode(blob);
    try { return { width: m.cols, height: m.rows, ...(await find(m, book, minArea)) }; } finally { m.delete(); }
  },
  /** PC로 보내기 연결: 카메라 프레임에서 QR 글자를 읽는다. 없으면 빈 문자열 */
  qr: async (img: ImageData) => {
    const m = cv.matFromImageData(img);
    const gray = new cv.Mat(), points = new cv.Mat(), straight = new cv.Mat();
    const d = new cv.QRCodeDetector();
    try {
      cv.cvtColor(m, gray, cv.COLOR_RGBA2GRAY);
      return d.detectAndDecode(gray, points, straight) as string;
    } finally {
      [m, gray, points, straight, d].forEach((x) => x.delete());
    }
  },
  /** 평가용: 글줄 직선도 (각 글줄을 직선으로 맞췄을 때 남는 오차) */
  measure: async (blob: Blob) => {
    const m = await decode(blob);
    try { return lineDeviation(cv, m); } finally { m.delete(); }
  },
  /** 원근 보정 (+ 휜 페이지 펴기) + 필터 → 결과 JPEG와 썸네일. 펴기에 실패하면 원근 보정만 쓰고 이유를 돌려준다. */
  process: async (blob: Blob, quad: Quad, filter: Filter, flatten = false) => {
    const m = await decode(blob);
    let flat = warpQuad(cv, m, quad);
    m.delete();
    let dewarpFail: string | undefined;
    let dewarpMs: number | undefined;
    if (flatten) {
      const r = dewarp(cv, flat);
      dewarpMs = Math.round(r.ms);
      if ('mat' in r) { flat.delete(); flat = r.mat; } else dewarpFail = r.fail;
    } else {
      const straight = deskew(cv, flat); // 모서리가 조금 어긋나 남은 기울기
      if (straight) { flat.delete(); flat = straight; }
    }
    const out = applyFilter(cv, flat, filter);
    flat.delete();
    try {
      return { image: await encode(out, 0.92), thumb: await encode(out, 0.8, 240), width: out.cols, height: out.rows, dewarpFail, dewarpMs };
    } finally {
      out.delete();
    }
  },
};
export type Ops = typeof ops;

/** OpenCV를 (처음 한 번) 불러온 뒤 작업을 실행한다. Worker와, Worker가 안 될 때 화면 스레드가 같이 쓴다. */
export async function run(op: keyof Ops, args: unknown[]): Promise<unknown> {
  if (!cv) {
    cv = await loadOpenCV();
    loadAI().then(() => { ai.ok = true; ai.note = null; }, (e: Error) => { ai.note = `AI 대신 OpenCV(${e.message})`; });
  }
  return (ops[op] as (...a: unknown[]) => Promise<unknown>)(...args);
}
