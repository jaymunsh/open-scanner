import { useEffect, useState, type RefObject } from 'react';
import { DETECT_SIZE, detectQuad, type Quad } from './detect';
import { loadOpenCV, type CV } from './opencv';

/**
 * 카메라 화면에서 문서 사각형을 실시간으로 찾는다(초당 최대 약 12회, 작게 줄인 프레임).
 * OpenCV는 카메라가 켜진 뒤에 불러온다. 좌표는 비디오 원본 해상도 기준.
 * ponytail: 메인 스레드에서 실행. iPhone에서 화면이 끊기면 Worker + OffscreenCanvas로 옮긴다.
 */
export function useLiveQuad(videoRef: RefObject<HTMLVideoElement | null>, active: boolean) {
  const [cv, setCv] = useState<CV | null>(null);
  const [quad, setQuad] = useState<Quad | null>(null);

  useEffect(() => {
    if (active && !cv) loadOpenCV().then(setCv).catch(() => {});
  }, [active, cv]);

  useEffect(() => {
    if (!cv || !active) { setQuad(null); return; }
    const small = document.createElement('canvas');
    const g = small.getContext('2d', { willReadFrequently: true })!;
    let raf = 0, last = 0, misses = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const v = videoRef.current;
      if (!v || v.readyState < 2 || !v.videoWidth || t - last < 80) return;
      last = t;
      const k = DETECT_SIZE / Math.min(v.videoWidth, v.videoHeight);
      small.width = Math.round(v.videoWidth * k);
      small.height = Math.round(v.videoHeight * k);
      g.drawImage(v, 0, 0, small.width, small.height);
      const q = detectQuad(cv, small);
      if (q) { misses = 0; setQuad(q.map((p) => ({ x: p.x / k, y: p.y / k })) as Quad); }
      else if (++misses > 3) setQuad(null); // 한두 번 놓친 것으로 깜빡이지 않게
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cv, active, videoRef]);

  return { cv, quad };
}
