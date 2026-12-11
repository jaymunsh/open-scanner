// 찍은 쪽·만든 문서·작업 공간을 IndexedDB에 보관한다. 앱을 껐다 켜도 남는다.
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

/**
 * 작업 공간: "영수증", "계약서"처럼 문서를 모아 두는 묶음.
 * 찍을 때 기본값도 여기 둔다. 필터는 이름(Filter id)만 저장하고, 처리는 src/scan이 한다.
 */
export type Space = {
  id: string;
  name: string;
  color: string;
  createdAt: number;
  filter?: string; // 새로 찍는 쪽의 기본 필터 이름. 없으면 앱 기본값
  book?: boolean; // 이 공간을 고르면 바꿀 촬영 모드(책이면 true). 없으면 그대로
  prefix?: string; // 새 문서 이름 앞말. 없으면 공간 이름(기본 공간은 scan)
  quality?: string; // 내보낼 때 기본 화질(high·normal·small). 없으면 설정의 기본값
};

/** 보관함의 문서: 만든 PDF와 그 쪽들. */
export type Doc = {
  id: string;
  spaceId: string;
  name: string;
  createdAt: number;
  updatedAt?: number; // 다시 열어 고친 때
  pages: number;
  size: number;
  blob: Blob; // 내보낼 PDF. 쪽을 고치면 다시 만든다
  thumb?: Blob; // 첫 쪽
  pageIds?: string[]; // 이 문서의 쪽들(pages 저장소의 id). 예전 버전에서 만든 PDF에는 없어서 쪽 편집이 안 된다
};

export const DEFAULT_SPACE = 'default';
/** 공간 색: 잉크색 바탕에서 라임과 같이 놓여도 구분되는 밝기로 맞췄다 */
export const SPACE_COLORS = ['#c6f36b', '#6ee0c0', '#7cc4ff', '#b8a5ff', '#ff8fb8', '#ff9d7e', '#f5c451'];
export const defaultSpace = (): Space => ({ id: DEFAULT_SPACE, name: '기본', color: SPACE_COLORS[0], createdAt: 0 });

/** 목록에 보이는 날짜: 마지막으로 고친 때 */
export const docTime = (d: Doc) => d.updatedAt ?? d.createdAt;

const STORE = 'pages';
const DOCS = 'docs';
const SPACES = 'spaces';
const TRASH = 'trash'; // 지운다고 표시해 둔 쪽의 id. 되돌릴 시간이 지나면(또는 다음에 켤 때) 실제로 지운다
let dbp: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('open-scanner', 4); // 4: trash 저장소 추가 (데이터는 그대로)
    r.onupgradeneeded = (e) => {
      const d = r.result, t = r.transaction!;
      for (const name of [STORE, DOCS, SPACES, TRASH]) if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath: 'id' });
      if (e.oldVersion < 3) {
        // v3: 작업 공간. 그전에 만든 PDF는 모두 '기본' 공간으로 옮긴다.
        // 찍던 쪽(pages)은 손대지 않는다: 어느 문서에도 들어 있지 않은 쪽이 곧 '찍는 중인 새 문서'다.
        t.objectStore(SPACES).put(defaultSpace());
        t.objectStore(DOCS).openCursor().onsuccess = (ev) => {
          const c = (ev.target as IDBRequest<IDBCursorWithValue | null>).result;
          if (!c) return;
          if (!c.value.spaceId) c.update({ ...c.value, spaceId: DEFAULT_SPACE });
          c.continue();
        };
      }
    };
    r.onsuccess = () => {
      // 다른 탭이 새 버전을 열려고 하면 비켜 준다 (안 그러면 그쪽 업그레이드가 막힌다)
      r.result.onversionchange = () => { r.result.close(); dbp = null; };
      res(r.result);
    };
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}

const done = (t: IDBTransaction) => new Promise<void>((res, rej) => {
  t.oncomplete = () => res();
  t.onerror = t.onabort = () => rej(t.error);
});

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, store = STORE): Promise<T> {
  const tx = (await db()).transaction(store, mode);
  const req = fn(tx.objectStore(store));
  await done(tx);
  return req.result;
}

/**
 * 문서의 쪽들. 문서를 안 주면 '찍는 중인 새 문서'의 쪽 = 어느 문서에도 들어 있지 않은 쪽.
 * ponytail: 찍는 중인 쪽을 찾으려고 문서 목록을 다 읽는다. 문서가 수백 개를 넘어 느려지면 pages에 docId 색인을 둔다.
 */
export async function listPages(doc?: Doc | null): Promise<Page[]> {
  const t = (await db()).transaction([STORE, DOCS, TRASH], 'readonly');
  const s = t.objectStore(STORE);
  const pages: Page[] = [];
  const gone = t.objectStore(TRASH).getAllKeys(); // 지운다고 표시한 쪽은 뺀다 (요청은 보낸 순서대로 끝난다)
  const load = (ids: IDBValidKey[]) => ids.forEach((id) => {
    const r = s.get(id) as IDBRequest<Page | undefined>;
    r.onsuccess = () => { if (r.result && !gone.result.includes(id)) pages.push(r.result); };
  });
  if (doc) load(doc.pageIds ?? []);
  else {
    const docs = t.objectStore(DOCS).getAll() as IDBRequest<Doc[]>, keys = s.getAllKeys();
    keys.onsuccess = () => {
      const used = new Set<IDBValidKey>(docs.result.flatMap((d) => d.pageIds ?? []));
      load(keys.result.filter((k) => !used.has(k)));
    };
  }
  await done(t);
  return pages.sort((a, b) => a.createdAt - b.createdAt);
}
/** id로 쪽들을 읽는다 (순서는 createdAt) */
export const getPages = (ids: string[]) => listPages({ pageIds: ids } as Doc);
export const addPage = (p: Page) => run('readwrite', (s) => s.put(p));
export const getPage = (id: string) => run('readonly', (s) => s.get(id) as IDBRequest<Page | undefined>);

/** 쪽을 지운다고 표시만 한다. 쪽은 그대로 있어 되돌릴 수 있고, 앱이 꺼져도 표시는 남는다. */
export async function trashPages(ids: string[]) {
  const t = (await db()).transaction(TRASH, 'readwrite');
  for (const id of ids) t.objectStore(TRASH).put({ id });
  await done(t);
}
/** 지움 표시를 거둔다 (되돌리기) */
export async function restorePages(ids: string[]) {
  const t = (await db()).transaction(TRASH, 'readwrite');
  for (const id of ids) t.objectStore(TRASH).delete(id);
  await done(t);
}
/** 표시해 둔 쪽을 실제로 지운다. ids를 안 주면 표시된 것 전부(앱을 켤 때: 지난번에 되돌리지 않은 채 꺼진 것 정리). */
export async function purgeTrash(ids?: string[]) {
  const t = (await db()).transaction([STORE, TRASH], 'readwrite');
  const kill = (keys: IDBValidKey[]) => keys.forEach((k) => { t.objectStore(STORE).delete(k); t.objectStore(TRASH).delete(k); });
  if (ids) kill(ids);
  else {
    const r = t.objectStore(TRASH).getAllKeys();
    r.onsuccess = () => kill(r.result);
  }
  await done(t);
}

/** 최신이 위 */
export async function listDocs(): Promise<Doc[]> {
  const all = await run('readonly', (s) => s.getAll() as IDBRequest<Doc[]>, DOCS);
  return all.map((d) => (d.spaceId ? d : { ...d, spaceId: DEFAULT_SPACE })).sort((a, b) => docTime(b) - docTime(a));
}
export const putDoc = (d: Doc) => run('readwrite', (s) => s.put(d), DOCS);

/** 문서와 그 쪽들을 한 번에 지운다 */
export async function deleteDocs(docs: Doc[]) {
  const t = (await db()).transaction([STORE, DOCS], 'readwrite');
  for (const d of docs) {
    t.objectStore(DOCS).delete(d.id);
    for (const id of d.pageIds ?? []) t.objectStore(STORE).delete(id);
  }
  await done(t);
}

/** 문서를 다른 공간으로 옮긴다 */
export async function moveDocs(docs: Doc[], spaceId: string) {
  const t = (await db()).transaction(DOCS, 'readwrite');
  for (const d of docs) t.objectStore(DOCS).put({ ...d, spaceId });
  await done(t);
}

/** 만든 순서. '기본' 공간은 늘 있다 */
export async function listSpaces(): Promise<Space[]> {
  const all = await run('readonly', (s) => s.getAll() as IDBRequest<Space[]>, SPACES);
  if (!all.some((s) => s.id === DEFAULT_SPACE)) all.push(defaultSpace());
  return all.sort((a, b) => a.createdAt - b.createdAt);
}
export const putSpace = (s: Space) => run('readwrite', (st) => st.put(s), SPACES);

/** 공간을 지운다. 안의 문서(docs)는 '기본' 공간으로 옮기거나(keep) 쪽까지 같이 지운다. 한 번에 되거나 아예 안 된다. */
export async function deleteSpace(id: string, docs: Doc[], keep: boolean) {
  if (id === DEFAULT_SPACE) return;
  const t = (await db()).transaction([STORE, DOCS, SPACES], 'readwrite');
  for (const d of docs) {
    if (keep) t.objectStore(DOCS).put({ ...d, spaceId: DEFAULT_SPACE });
    else {
      t.objectStore(DOCS).delete(d.id);
      for (const p of d.pageIds ?? []) t.objectStore(STORE).delete(p);
    }
  }
  t.objectStore(SPACES).delete(id);
  await done(t);
}

/** 기기에서 차지하는 용량. originals: 그중 저장한 문서의 촬영 원본(지워서 비울 수 있는 몫) */
export type Usage = { bytes: number; originals: number; pages: number; docs: number };
const pageBytes = (p: Page) => p.image.size + p.thumb.size + (p.original?.size ?? 0);

/** 문서 하나(docs를 주면) 또는 앱 전체가 쓰는 용량. 전체에는 찍는 중인 쪽도 들어간다. */
export async function usage(only?: Doc): Promise<Usage> {
  const docs = only ? [only] : await listDocs();
  const pages = only ? await listPages(only) : await run('readonly', (s) => s.getAll() as IDBRequest<Page[]>);
  const saved = new Set(docs.flatMap((d) => d.pageIds ?? []));
  const u: Usage = { bytes: 0, originals: 0, pages: pages.length, docs: docs.length };
  for (const d of docs) u.bytes += d.blob.size + (d.thumb?.size ?? 0);
  for (const p of pages) {
    u.bytes += pageBytes(p);
    if (saved.has(p.id)) u.originals += p.original?.size ?? 0;
  }
  return u;
}

/**
 * 문서들의 촬영 원본을 지워 용량을 줄인다. PDF와 보정된 쪽 사진은 그대로라 회전·순서·삭제·쪽 추가는 계속 된다.
 * 원본이 없으면 모서리·필터를 처음부터 다시 맞출 수 없으므로, 맞춰 둔 모서리(quad)도 같이 지운다.
 */
export async function stripOriginals(docs: Doc[]) {
  const t = (await db()).transaction(STORE, 'readwrite');
  const s = t.objectStore(STORE);
  for (const id of docs.flatMap((d) => d.pageIds ?? [])) {
    const r = s.get(id) as IDBRequest<Page | undefined>;
    r.onsuccess = () => {
      if (!r.result?.original) return;
      const { original: _o, quad: _q, ...rest } = r.result;
      s.put(rest);
    };
  }
  await done(t);
}

/** 브라우저가 알려 주는 저장 한도와 보관 방식. 알려 주지 않는 브라우저면 null */
export type Device = { free: number | null; persisted: boolean | null };
export async function device(): Promise<Device> {
  const st = navigator.storage;
  const e = await st?.estimate?.().catch(() => null);
  const persisted = (await st?.persisted?.().catch(() => null)) ?? null;
  return { free: e?.quota != null && e.usage != null ? Math.max(0, e.quota - e.usage) : null, persisted };
}

/** 문서와 그 쪽들을 한 번에 넣는다 (백업에서 가져오기). 한 문서씩: 큰 보관함도 한꺼번에 메모리에 올리지 않는다 */
export async function putDocWithPages(d: Doc, pages: Page[]) {
  const t = (await db()).transaction([STORE, DOCS], 'readwrite');
  for (const p of pages) t.objectStore(STORE).put(p);
  t.objectStore(DOCS).put(d);
  await done(t);
}

/** 보관함을 비운다: 문서·그 쪽들·작업 공간(기본 공간은 다시 생긴다). 아직 저장하지 않은 '찍는 중' 쪽은 남긴다 */
export async function clearLibrary() {
  const docs = await listDocs();
  const t = (await db()).transaction([STORE, DOCS, SPACES], 'readwrite');
  for (const d of docs) for (const id of d.pageIds ?? []) t.objectStore(STORE).delete(id);
  t.objectStore(DOCS).clear();
  t.objectStore(SPACES).clear();
  await done(t);
}

/** 문서 기록만 지운다. 쪽은 다른 문서로 옮겨 갔거나(사진 옮기기·합치기) 되돌리기로 다시 쓰므로 남긴다 */
export const deleteDocRecord = (id: string) => run('readwrite', (s) => s.delete(id), DOCS);
