// 화면 스레드에서 scan Worker를 부르는 얇은 창구. Worker는 처음 부를 때 만든다(OpenCV 지연 로드).
// Worker가 안 뜨거나 Worker 안에서 OpenCV가 실패하면 화면 스레드에서 직접 처리한다(느리지만 동작).
import type { Quad } from './detect';
import type { Filter } from './enhance';
import type { Ops } from './ops';

type Result<K extends keyof Ops> = Awaited<ReturnType<Ops[K]>>;

let worker: Worker | null = null;
let main = false; // true면 화면 스레드에서 처리
let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

/** 대체 경로를 쓰는 중인지 (상태 표시용) */
export const onMainThread = () => main;

function failAll(msg: string) {
  pending.forEach((p) => p.reject(new Error(msg)));
  pending.clear();
}

function call<K extends keyof Ops>(op: K, args: unknown[], transfer: Transferable[] = []): Promise<Result<K>> {
  if (main) return import('./ops').then((m) => m.run(op, args)) as Promise<Result<K>>;
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const { id, result, error } = e.data;
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (error) p.reject(new Error(error));
      else p.resolve(result);
    };
    // Worker 스크립트를 못 띄웠거나 죽었다: 기다리는 요청을 끝내고 화면 스레드로 바꾼다.
    worker.onerror = (e) => { e.preventDefault(); worker?.terminate(); worker = null; main = true; failAll(`Worker 오류: ${e.message || '시작 실패'}`); };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker!.postMessage({ id, op, args }, transfer);
  });
}

export const scan = {
  /** OpenCV 준비. Worker에서 실패하면 화면 스레드로 한 번 더 시도하고, 그래도 안 되면 두 이유를 함께 던진다. */
  ready: () => call('ready', []).catch(async (e: Error) => {
    worker?.terminate(); worker = null; main = true;
    try { return await call('ready', []); } catch (e2) { throw new Error(`${e.message} / 화면 스레드: ${(e2 as Error).message}`); }
  }),
  aiNote: () => call('aiNote', []),
  live: (img: ImageData, book = false) => call('live', [img, book], [img.data.buffer]),
  capture: (frames: ImageBitmap[], book = false) => call('capture', [frames, book], frames),
  find: (blob: Blob, book = false) => call('find', [blob, book]),
  qr: (img: ImageData) => call('qr', [img], [img.data.buffer]),
  measure: (blob: Blob) => call('measure', [blob]),
  process: (blob: Blob, quad: Quad, filter: Filter, dewarp = false) => call('process', [blob, quad, filter, dewarp]),
};
