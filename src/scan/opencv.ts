// OpenCV.js 지연 로드. 첫 화면을 막지 않도록 필요할 때 <script>로 붙인다.
// ponytail: 메인 스레드에서 실행. M2에서 실시간 인식이 화면을 끊으면 Worker로 옮긴다.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CV = any;

let loading: Promise<CV> | null = null;

export function loadOpenCV(): Promise<CV> {
  loading ??= new Promise<CV>((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/wasm/opencv.js';
    s.async = true;
    s.onerror = () => { loading = null; reject(new Error('OpenCV.js를 불러오지 못했습니다')); };
    s.onload = () => {
      const cv = (window as unknown as { cv: CV }).cv;
      // Emscripten 모듈은 자기 자신을 넘기는 then()을 가진 thenable이라 그대로 resolve하면
      // 끝없이 풀린다. 초기화를 기다린 뒤 then을 지우고 넘긴다.
      cv.then((ready: CV) => { delete ready.then; resolve(ready); });
    };
    document.head.appendChild(s);
  });
  return loading;
}
