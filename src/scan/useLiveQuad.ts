import { useEffect, useRef, useState, type RefObject } from 'react';
import { onMainThread, scan } from './client';
import { DETECT_SIZE, type Quad } from './detect';

/** 화면 변화 감지용 아주 작은 흑백 사본 (32×24) */
const SIG_W = 32, SIG_H = 24;
export type Motion = {
  /** 직전 프레임 대비 변화 (0~255 평균 밝기 차) */
  last: number;
  /** 기준 화면(자동 촬영한 순간) 이후 한 번이라도 크게 바뀌었나 (손으로 페이지를 넘김 등) */
  changed: boolean;
  /** 지금 화면을 기준으로 삼는다 */
  mark: () => void;
};
const BIG_CHANGE = 20;

/** 화면에 작게 보여 주는 인식 상태. 실패 이유는 오너가 그대로 알려줄 수 있게 짧게. */
export type DetectStatus = { kind: 'loading' } | { kind: 'running'; main: boolean } | { kind: 'error'; reason: string };

/**
 * 카메라 화면에서 문서 사각형을 실시간으로 찾는다. 작게 줄인 프레임을 Worker로 보내고,
 * 앞 요청이 끝나야 다음을 보낸다(최대 초당 약 12회). 좌표는 비디오 원본 해상도 기준.
 * 책 모드면 윤곽이 휜 펼친 책도 찾는다. 화면 변화량도 함께 잰다(자동 촬영의 페이지 넘김 감지).
 */
export function useLiveQuad(videoRef: RefObject<HTMLVideoElement | null>, active: boolean, book: boolean) {
  const [loaded, setLoaded] = useState(false);
  const [quad, setQuad] = useState<Quad | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const motion = useRef<Motion>({ last: 0, changed: false, mark: () => {} });

  useEffect(() => {
    if (!active || loaded) return;
    setError(null);
    scan.ready().then(() => setLoaded(true)).catch((e: Error) => setError(e.message));
  }, [active, loaded, attempt]);

  useEffect(() => {
    if (!loaded || !active) { setQuad(null); return; }
    const small = document.createElement('canvas');
    const g = small.getContext('2d', { willReadFrequently: true })!;
    const tiny = document.createElement('canvas');
    tiny.width = SIG_W; tiny.height = SIG_H;
    const tg = tiny.getContext('2d', { willReadFrequently: true })!;
    let prev: Float32Array | null = null, ref: Float32Array | null = null;
    const m = motion.current;
    m.mark = () => { ref = prev; m.changed = false; };
    const diff = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
    let raf = 0, last = 0, misses = 0, busy = false, stopped = false;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const v = videoRef.current;
      if (busy || !v || v.readyState < 2 || !v.videoWidth || t - last < 80) return;
      last = t;
      const k = DETECT_SIZE / Math.min(v.videoWidth, v.videoHeight);
      small.width = Math.round(v.videoWidth * k);
      small.height = Math.round(v.videoHeight * k);
      g.drawImage(v, 0, 0, small.width, small.height);
      tg.drawImage(small, 0, 0, SIG_W, SIG_H);
      const px = tg.getImageData(0, 0, SIG_W, SIG_H).data;
      const sig = new Float32Array(SIG_W * SIG_H);
      for (let i = 0; i < sig.length; i++) sig[i] = (px[4 * i] + px[4 * i + 1] + px[4 * i + 2]) / 3;
      m.last = prev ? diff(sig, prev) : 0;
      if (ref && diff(sig, ref) > BIG_CHANGE) m.changed = true;
      prev = sig;
      busy = true;
      let img: ImageData;
      try { img = g.getImageData(0, 0, small.width, small.height); } catch (e) { busy = false; setError(`프레임 읽기 실패: ${(e as Error).message}`); return; }
      scan.live(img, book).then((q) => {
        if (stopped) return;
        setError(null);
        if (q) { misses = 0; setQuad(q.map((p) => ({ x: p.x / k, y: p.y / k })) as Quad); }
        else if (++misses > 3) setQuad(null); // 한두 번 놓친 것으로 깜빡이지 않게
      }).catch((e: Error) => { if (!stopped) setError(e.message); }).finally(() => { busy = false; });
    };
    raf = requestAnimationFrame(tick);
    return () => { stopped = true; cancelAnimationFrame(raf); };
  }, [loaded, active, videoRef, book]);

  const status: DetectStatus = error ? { kind: 'error', reason: error }
    : loaded ? { kind: 'running', main: onMainThread() } : { kind: 'loading' };
  /** 실패 뒤 다시 시도 (상태 표시를 누르면) */
  const retry = () => { setError(null); setAttempt((n) => n + 1); };
  return { loaded, quad, motion, status, retry };
}
