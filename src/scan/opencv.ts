// OpenCV.js(약 10MB) 지연 로드. 화면(window)과 Worker 양쪽에서 쓴다.
// 모듈 Worker에서는 importScripts를 못 쓰므로 받아서 직접 실행한다. 서비스 워커가 캐시한다.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CV = any;

let loading: Promise<CV> | null = null;
const TIMEOUT_MS = 60_000;

export function loadOpenCV(): Promise<CV> {
  loading ??= (async () => {
    const res = await fetch('/wasm/opencv.js');
    if (!res.ok) throw new Error(`OpenCV.js 받기 실패(HTTP ${res.status})`);
    const text = await res.text();
    if (text.length < 1e6) throw new Error(`OpenCV.js가 잘렸습니다(${text.length}바이트)`);
    // wasm 컴파일이 실패하면 Emscripten은 abort를 던질 뿐(then이 영영 안 불린다): 그 이유를 잡아 실패로 돌린다.
    return await new Promise<CV>((resolve, reject) => {
      const onAbort = (e: PromiseRejectionEvent) => {
        const r = String(e.reason?.message ?? e.reason);
        if (/abort|wasm|WebAssembly|memory/i.test(r)) { e.preventDefault(); done(); reject(new Error(`OpenCV 초기화 실패: ${r.slice(0, 120)}`)); }
      };
      const timer = setTimeout(() => { done(); reject(new Error('OpenCV 초기화가 60초 안에 끝나지 않았습니다')); }, TIMEOUT_MS);
      const done = () => { clearTimeout(timer); self.removeEventListener('unhandledrejection', onAbort); };
      self.addEventListener('unhandledrejection', onAbort);
      try {
        new Function(text).call(self);
      } catch (e) {
        done();
        throw new Error(`OpenCV.js 실행 실패: ${e instanceof Error ? e.message : e}`);
      }
      const cv = (self as unknown as { cv: CV }).cv;
      // Emscripten 모듈은 자기 자신을 넘기는 then()을 가진 thenable이라 그대로 resolve하면
      // 끝없이 풀린다. 초기화를 기다린 뒤 then을 지우고 넘긴다.
      cv.then((ready: CV) => { done(); delete ready.then; resolve(ready); });
    });
  })().catch((e) => { loading = null; throw e; });
  return loading;
}
