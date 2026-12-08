import { useEffect, useRef, useState, type RefObject } from 'react';
import type { Quad } from './detect';
import type { Motion } from './useLiveQuad';

export type AutoState = 'off' | 'searching' | 'holding' | 'waiting';

const HOLD_MS = 1000; // 이만큼 사각형과 화면이 멈춰 있으면 찍는다
const STILL = 0.015; // 프레임 대각선 대비 모서리 움직임이 이보다 작으면 '멈춤'
const STILL_FRAME = 6; // 직전 프레임 대비 화면 변화가 이보다 작으면 '멈춤' (0~255)

/** 네 모서리 중 가장 많이 움직인 거리 / 프레임 대각선 */
export function quadShift(a: Quad, b: Quad, w: number, h: number) {
  return Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y))) / Math.hypot(w, h);
}

/**
 * 자동 촬영: 문서 사각형과 화면이 1초쯤 멈추고 흔들림이 없으면 onFire를 부른다.
 * 찍은 뒤에는 화면이 한 번 크게 바뀔 때(종이를 바꾸거나 책장을 넘김)까지 기다렸다가 다시 멈추면 찍는다.
 */
export function useAutoCapture(
  quad: Quad | null, size: { w: number; h: number } | null, enabled: boolean,
  motion: RefObject<Motion>, onFire: () => void | Promise<boolean | void>,
): AutoState {
  const [state, setState] = useState<AutoState>('off');
  const prev = useRef<Quad | null>(null);
  const since = useRef(0);
  const fired = useRef(false);
  const fire = useRef(onFire);
  fire.current = onFire;

  useEffect(() => {
    if (!enabled || !size) { setState('off'); return; }
    const now = performance.now();
    const m = motion.current;
    if (fired.current && m.changed) fired.current = false; // 페이지가 바뀌었다
    const last = prev.current;
    prev.current = quad;
    if (fired.current) { setState('waiting'); return; }
    if (!quad) { setState('searching'); return; }
    if (!last || quadShift(quad, last, size.w, size.h) > STILL || m.last > STILL_FRAME || m.blurry) since.current = now;
    if (now - since.current >= HOLD_MS) {
      fired.current = true;
      m.mark();
      setState('waiting');
      // onFire가 false를 돌려주면(찍은 사진이 흔들림 등) 다시 멈추기를 기다려 찍는다
      Promise.resolve(fire.current()).then((ok) => { if (ok === false) { fired.current = false; since.current = performance.now(); } }, () => {});
    } else {
      setState('holding');
    }
  }, [quad, size, enabled, motion]);

  return state;
}
