// izi-filter src/camera/useCamera.ts에서 가져와 후면 카메라 전용으로 줄였다.
// 전면 전환·셀피 줌 보관·렌즈 세기는 뺐다. 플래시(손전등)는 기기가 지원할 때만.
import { useCallback, useEffect, useRef, useState } from 'react';

export function useCamera() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [torch, setTorchState] = useState<boolean | null>(null); // null: 지원 안 함
  const trackRef = useRef<MediaStreamTrack | null>(null);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    setReady(false);
    setError(null);

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('카메라를 사용할 수 없습니다. HTTPS 또는 localhost 환경이 필요합니다.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 4032 },
            height: { ideal: 3024 },
            aspectRatio: { ideal: 4 / 3 },
            frameRate: { ideal: 30 },
          },
          audio: false,
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        const track = stream.getVideoTracks()[0];
        trackRef.current = track ?? null;
        const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean };
        setTorchState(caps.torch ? false : null);
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          await v.play().catch(() => {});
        }
      } catch (e) {
        if (!cancelled)
          setError(e instanceof DOMException && e.name === 'NotAllowedError'
            ? '카메라 권한이 거부되었습니다. 설정에서 허용해주세요.'
            : '카메라를 시작할 수 없습니다.');
      }
    }
    // 백그라운드에서 돌아왔을 때 iOS가 끊은 카메라를 다시 켠다.
    const resume = () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      const v = videoRef.current;
      const dead = !stream || stream.getTracks().every((t) => t.readyState === 'ended');
      const stalled = !!v && v.readyState < 2;
      if (dead || stalled) setNonce((n) => n + 1);
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', resume);
    start();

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', resume);
      stream?.getTracks().forEach((t) => t.stop());
      const v = videoRef.current;
      if (v?.srcObject === stream) { v.pause(); v.srcObject = null; }
    };
  }, [nonce]);

  const onLoaded = useCallback(() => {
    const v = videoRef.current;
    if (v && v.videoWidth) setSize({ w: v.videoWidth, h: v.videoHeight });
    setReady(true);
  }, []);

  const setTorch = useCallback(async (on: boolean) => {
    try {
      await trackRef.current?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
      setTorchState(on);
    } catch { setTorchState(null); }
  }, []);

  const retry = useCallback(() => setNonce((n) => n + 1), []);

  return { videoRef, ready, error, size, onLoaded, torch, setTorch, retry };
}
