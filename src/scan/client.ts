// 화면 스레드에서 scan Worker를 부르는 얇은 창구. Worker는 처음 부를 때 만든다(OpenCV 지연 로드).
import type { Quad } from './detect';
import type { Filter } from './enhance';
import type { Ops } from './worker';

type Result<K extends keyof Ops> = Awaited<ReturnType<Ops[K]>>;

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function call<K extends keyof Ops>(op: K, args: unknown[], transfer: Transferable[] = []): Promise<Result<K>> {
  if (!worker) {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e) => {
      const { id, result, error } = e.data;
      const p = pending.get(id)!;
      pending.delete(id);
      if (error) p.reject(new Error(error));
      else p.resolve(result);
    };
  }
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker!.postMessage({ id, op, args }, transfer);
  });
}

export const scan = {
  ready: () => call('ready', []),
  live: (img: ImageData, book = false) => call('live', [img, book], [img.data.buffer]),
  capture: (frames: ImageBitmap[], book = false) => call('capture', [frames, book], frames),
  find: (blob: Blob, book = false) => call('find', [blob, book]),
  qr: (img: ImageData) => call('qr', [img], [img.data.buffer]),
  measure: (blob: Blob) => call('measure', [blob]),
  process: (blob: Blob, quad: Quad, filter: Filter, dewarp = false) => call('process', [blob, quad, filter, dewarp]),
};
