// 찍은 페이지를 IndexedDB에 보관한다. 앱을 껐다 켜도 남는다.
export type Page = { id: string; createdAt: number; width: number; height: number; image: Blob; thumb: Blob };

const STORE = 'pages';
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('open-scanner', 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await db()).transaction(STORE, mode);
  const req = fn(tx.objectStore(STORE));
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
export const deletePage = (id: string) => run('readwrite', (s) => s.delete(id));
