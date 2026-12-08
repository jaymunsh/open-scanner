/// <reference lib="webworker" />
// scan Worker: 메시지를 받아 ops.ts의 작업을 실행한다.
import { run, type Ops } from './ops';

self.onmessage = async (e: MessageEvent<{ id: number; op: keyof Ops; args: unknown[] }>) => {
  const { id, op, args } = e.data;
  try {
    self.postMessage({ id, result: await run(op, args) });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
