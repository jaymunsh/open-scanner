import { useEffect, useState, type RefObject } from 'react';
import { scan } from './client';
import { DETECT_SIZE, type Quad } from './detect';

/**
 * 카메라 화면에서 문서 사각형을 실시간으로 찾는다. 작게 줄인 프레임을 Worker로 보내고,
 * 앞 요청이 끝나야 다음을 보낸다(최대 초당 약 12회). 좌표는 비디오 원본 해상도 기준.
 */
export function useLiveQuad(videoRef: RefObject<HTMLVideoElement | null>, active: boolean) {
  const [loaded, setLoaded] = useState(false);
  const [quad, setQuad] = useState<Quad | null>(null);

  useEffect(() => {
    if (active && !loaded) scan.ready().then(() => setLoaded(true)).catch(() => {});
  }, [active, loaded]);

  useEffect(() => {
    if (!loaded || !active) { setQuad(null); return; }
    const small = document.createElement('canvas');
    const g = small.getContext('2d', { willReadFrequently: true })!;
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
      busy = true;
      scan.live(g.getImageData(0, 0, small.width, small.height)).then((q) => {
        if (stopped) return;
        if (q) { misses = 0; setQuad(q.map((p) => ({ x: p.x / k, y: p.y / k })) as Quad); }
        else if (++misses > 3) setQuad(null); // 한두 번 놓친 것으로 깜빡이지 않게
      }).catch(() => {}).finally(() => { busy = false; });
    };
    raf = requestAnimationFrame(tick);
    return () => { stopped = true; cancelAnimationFrame(raf); };
  }, [loaded, active, videoRef]);

  return { loaded, quad };
}
