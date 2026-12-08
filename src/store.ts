// 찍은 페이지를 IndexedDB에 보관한다. 앱을 껐다 켜도 남는다.
import type { Quad } from './scan/detect';
import type { Filter } from './scan/enhance';

export type Page = {
  id: string;
  createdAt: number; // 정렬 기준. 순서 바꾸기는 이웃 페이지와 이 값을 맞바꾼다
  width: number;
  height: number;
  image: Blob; // 보정 결과 (PDF에 들어갈 것)
  thumb: Blob;
  // 다시 보정하려고 남겨 두는 촬영 원본과 설정. M1에서 찍은 페이지에는 없다.
  original?: Blob;
  quad?: Quad;
  filter?: Filter;
  dewarp?: boolean; // 휜 페이지 펴기를 켰나 (책 모드)
  dewarpFail?: string; // 펴기에 실패해 원근 보정만 쓴 이유
  rotate?: number; // 검토 화면에서 돌린 횟수 (시계 방향 90° 단위). 다시 보정해도 유지
};

/** 보관함: 만든 PDF. 페이지를 지우고 새로 찍어도 남는다. */
export type Doc = { id: string; name: string; createdAt: number; pages: number; size: number; blob: Blob; thumb?: Blob /* 첫 쪽 */ };

const STORE = 'pages';
const DOCS = 'docs';
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('open-scanner', 2);
    r.onupgradeneeded = () => {
      for (const name of [STORE, DOCS]) if (!r.result.objectStoreNames.contains(name)) r.result.createObjectStore(name, { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, store = STORE): Promise<T> {
  const tx = (await db()).transaction(store, mode);
  const req = fn(tx.objectStore(store));
  return new Promise((res, rej) => {
    tx.oncomplete = () => res(req.result);
    tx.onerror = tx.onabort = () => rej(tx.error);
  });
}

export async function listPages(): Promise<Page[]> {
  const all = await run('readonly', (s) => s.getAll() as IDBRequest<Page[]>);
  return all.sort((a, b) => a.createdAt - b.createdAt);
}
export const addPage = (p: Page) => run('readwrite', (s) => s.put(p));
export const getPage = (id: string) => run('readonly', (s) => s.get(id) as IDBRequest<Page | undefined>);
export const deletePage = (id: string) => run('readwrite', (s) => s.delete(id));
export const clearPages = () => run('readwrite', (s) => s.clear());

/** 최신이 위 */
export async function listDocs(): Promise<Doc[]> {
  const all = await run('readonly', (s) => s.getAll() as IDBRequest<Doc[]>, DOCS);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}
export const putDoc = (d: Doc) => run('readwrite', (s) => s.put(d), DOCS);
export const deleteDoc = (id: string) => run('readwrite', (s) => s.delete(id), DOCS);
