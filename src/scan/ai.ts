// AI 문서 모서리 인식: DocAligner(DocsaidLab, Apache-2.0)의 lcnet100 heatmap 모델(4.7MB)을
// onnxruntime-web(wasm, 단일 스레드)으로 돌린다. 모델(/models)·wasm(Vite가 assets로 내보낸다)은 처음 쓸 때 받고 서비스 워커가 캐시한다.
// 입력 256×256 BGR 0~1, 출력 모서리 4개(왼위·오른위·오른아래·왼아래)의 128×128 heatmap.
import * as ort from 'onnxruntime-web/wasm';
import { orderQuad, polyArea, type Point, type Quad } from './detect';
import type { CV } from './opencv';

export const AI_MODEL = '/models/docaligner-lcnet100.onnx';
const IN = 256, OUT = 128;
/** heatmap 최고값이 이보다 낮은 모서리가 있으면 못 찾은 것 (DocAligner 기본값과 같다) */
const MIN_SCORE = 0.3;

/**
 * AI 모서리를 원본에서 RANSAC으로 다듬을 때 모서리가 움직여도 되는 거리(px): heatmap 반 칸.
 * SmartDoc에서 더 멀리 허용하면 어수선한 배경의 다른 직선으로 튀어 오히려 나빠졌다(docs/detect-eval.md).
 */
export const aiRefineLimit = (w: number, h: number) => 0.5 * Math.hypot(w, h) / OUT;

let session: Promise<ort.InferenceSession> | null = null;

/** 모델을 (처음 한 번) 불러온다. 실패하면 계속 실패로 남는다(지금 방식으로 대체). */
export function loadAI(): Promise<ort.InferenceSession> {
  session ??= (async () => {
    ort.env.wasm.numThreads = 1; // 여러 스레드는 cross-origin isolation이 필요하다
    const res = await fetch(AI_MODEL);
    if (!res.ok) throw new Error(`AI 모델 받기 실패(HTTP ${res.status})`);
    return ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ['wasm'] });
  })();
  return session;
}

/** RGBA Mat을 모델에 넣고 모서리 4개(왼위·오른위·오른아래·왼아래)의 위치(입력 좌표)와 heatmap 최고값을 돌려준다. */
export async function aiCorners(cv: CV, img: CV): Promise<{ pts: Point[]; scores: number[] }> {
  const s = await loadAI();
  const small = new cv.Mat();
  const N = IN * IN, t = new Float32Array(3 * N);
  try {
    cv.resize(img, small, new cv.Size(IN, IN), 0, 0, cv.INTER_AREA);
    const d = small.data as Uint8Array;
    for (let i = 0; i < N; i++) { t[i] = d[4 * i + 2] / 255; t[N + i] = d[4 * i + 1] / 255; t[2 * N + i] = d[4 * i] / 255; }
  } finally { small.delete(); }
  const out = await s.run({ img: new ort.Tensor('float32', t, [1, 3, IN, IN]) });
  const hm = out.heatmap.data as Float32Array;
  const pts: Point[] = [], scores: number[] = [];
  for (let c = 0; c < 4; c++) {
    const h = hm.subarray(c * OUT * OUT, (c + 1) * OUT * OUT);
    let m = 0;
    for (let i = 1; i < h.length; i++) if (h[i] > h[m]) m = i;
    scores.push(h[m]);
    // 최고점 둘레(±6칸)에서 문턱값을 넘는 칸의 가중 중심. ponytail: DocAligner는 가장 큰 덩어리의 중심을 쓴다. 덩어리가 길게 퍼지는 장면이 많으면 그렇게.
    const mx = m % OUT, my = (m / OUT) | 0;
    const floor = h[m] >= MIN_SCORE ? MIN_SCORE : h[m] * 0.5; // 약한 모서리도 위치는 낸다 (고르는 쪽이 점수로 판단)
    let sw = 0, sx = 0, sy = 0;
    for (let y = Math.max(0, my - 6); y <= Math.min(OUT - 1, my + 6); y++) for (let x = Math.max(0, mx - 6); x <= Math.min(OUT - 1, mx + 6); x++) {
      const v = h[y * OUT + x];
      if (v >= floor) { sw += v; sx += v * x; sy += v * y; }
    }
    pts.push({ x: (sx / sw + 0.5) * img.cols / OUT, y: (sy / sw + 0.5) * img.rows / OUT });
  }
  return { pts, scores };
}

/**
 * 종이가 화면을 크게 채우면(바로 위에서 가까이 찍음) 모서리 heatmap이 약해져 못 찾는다. 이때는 둘레에 이 비율만큼 가장자리를 늘여 붙여
 * 종이를 작게 만들어 다시 넣는다. 노트북 위 여백 많은 종이 108장에서 가장 약한 모서리 점수 중앙값 0.36 → 0.87 (docs/detect-eval.md 4절).
 */
export const AI_PADS = [0, 0.1, 0.2];

/** RGBA Mat에서 문서 네 모서리를 찾는다(입력 좌표). 못 찾으면 null. score는 네 모서리 heatmap 최고값 중 가장 낮은 값. pad: 둘레를 늘여 붙일 비율 */
export async function aiDetect(cv: CV, img: CV, minArea = 0.15, pad = 0): Promise<{ quad: Quad; score: number; scores: number[] } | null> {
  let src = img, p = 0;
  if (pad) {
    p = Math.round(pad * Math.max(img.cols, img.rows));
    src = new cv.Mat();
    cv.copyMakeBorder(img, src, p, p, p, p, cv.BORDER_REPLICATE);
  }
  let pts: Point[], scores: number[];
  try { ({ pts, scores } = await aiCorners(cv, src)); } finally { if (src !== img) src.delete(); }
  pts = pts.map((q) => ({ x: q.x - p, y: q.y - p }));
  const score = Math.min(...scores);
  if (score < MIN_SCORE) return null;
  const q = orderQuad(pts);
  const sure = q.map((p) => scores[pts.indexOf(p)]); // 모서리별 heatmap 최고값 (q 순서)
  // 볼록하고 사진의 minArea(기본 15%) 이상을 덮어야 문서로 본다 (지금 방식과 같은 기준)
  const turn = q.map((a, i) => { const b = q[(i + 1) % 4], c = q[(i + 2) % 4]; return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x); });
  if (!(turn.every((v) => v > 0) || turn.every((v) => v < 0))) return null;
  if (polyArea(q) < minArea * img.cols * img.rows) return null;
  return { quad: q, score, scores: sure };
}
