// OpenCV.js(약 10MB) 지연 로드. 화면(window)과 Worker 양쪽에서 쓴다.
// 모듈 Worker에서는 importScripts를 못 쓰므로 받아서 직접 실행한다. 서비스 워커가 캐시한다.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CV = any;

let loading: Promise<CV> | null = null;

export function loadOpenCV(): Promise<CV> {
  loading ??= (async () => {
    const res = await fetch('/wasm/opencv.js');
    if (!res.ok) throw new Error('OpenCV.js를 불러오지 못했습니다');
    new Function(await res.text()).call(self);
    const cv = (self as unknown as { cv: CV }).cv;
    // Emscripten 모듈은 자기 자신을 넘기는 then()을 가진 thenable이라 그대로 resolve하면
    // 끝없이 풀린다. 초기화를 기다린 뒤 then을 지우고 넘긴다.
    return new Promise<CV>((resolve) => cv.then((ready: CV) => { delete ready.then; resolve(ready); }));
  })().catch((e) => { loading = null; throw e; });
  return loading;
}
