import { useEffect, useRef, useState } from 'react';
import type { Quad } from './detect';

export type AutoState = 'off' | 'searching' | 'holding' | 'waiting';

const HOLD_MS = 1000; // 이만큼 사각형이 멈춰 있으면 찍는다
const STILL = 0.015; // 프레임 대각선 대비 모서리 움직임이 이보다 작으면 '멈춤'
const MOVED = 0.1; // 찍은 뒤 이만큼 바뀌어야(페이지 넘김) 다음을 찍는다

/** 네 모서리 중 가장 많이 움직인 거리 / 프레임 대각선 */
export function quadShift(a: Quad, b: Quad, w: number, h: number) {
  return Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y))) / Math.hypot(w, h);
}

/**
 * 자동 촬영: 문서 사각형이 잠깐 멈추면 onFire를 부른다. 찍은 뒤에는 문서가 잠깐(0.5초) 사라지거나
 * 크게 바뀔 때(종이를 바꿈)까지 기다린다.
 * ponytail: 책은 페이지를 넘겨도 윤곽이 그대로라 다시 찍지 않는다. 책 모드(M4)에서 내용 변화로 판단.
 */
export function useAutoCapture(
  quad: Quad | null, size: { w: number; h: number } | null, enabled: boolean, onFire: () => void,
): AutoState {
  const [state, setState] = useState<AutoState>('off');
  const prev = useRef<Quad | null>(null);
  const since = useRef(0);
  const seen = useRef(0);
  const fired = useRef<Quad | null>(null);
  const fire = useRef(onFire);
  fire.current = onFire;

  useEffect(() => {
    if (!enabled || !size) { setState('off'); return; }
    const now = performance.now();
    if (!quad) { prev.current = null; setState(fired.current ? 'waiting' : 'searching'); return; }
    if (fired.current && (now - seen.current > 500 || quadShift(quad, fired.current, size.w, size.h) > MOVED)) fired.current = null;
    seen.current = now;
    const last = prev.current;
    prev.current = quad;
    if (fired.current) { setState('waiting'); return; }
    if (!last || quadShift(quad, last, size.w, size.h) > STILL) since.current = now;
    if (now - since.current >= HOLD_MS) {
      fired.current = quad;
      setState('waiting');
      fire.current();
    } else {
      setState('holding');
    }
  }, [quad, size, enabled]);

  return state;
}
