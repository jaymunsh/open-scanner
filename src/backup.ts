// 보관함 백업: 작업 공간·문서(PDF)·쪽(결과·썸네일·원본)·설정을 ZIP 한 개로 묶고, 다시 풀어 넣는다.
// 다른 주소에서 만든 백업도 가져올 수 있게 backup.json에 형식 버전을 둔다. 형식이 바뀌면 BACKUP_VERSION을 올리고 upgrade()에 옮기는 법을 더한다.
// 파일은 하나씩 다룬다: 만들 때는 Blob을 이어 붙이기만 하고(zip), 읽을 때는 필요한 조각만 잘라 읽는다(unzip). 큰 보관함도 메모리에 다 올리지 않는다.
import { isQuality } from './export';
import { isFilter } from './scan/enhance';
import { clearLibrary, DEFAULT_SPACE, defaultSpace, listDocs, listPages, listSpaces, putDocWithPages, putSpace, SPACE_COLORS, type Doc, type Page, type Space } from './store';
import { timestampName, zip } from './utils/share';

export const BACKUP_VERSION = 1;
const MANIFEST = 'backup.json';

type PageMeta = Omit<Page, 'image' | 'thumb' | 'original'> & { image: string; thumb: string; original?: string };
type DocMeta = Omit<Doc, 'blob' | 'thumb'> & { blob: string; thumb?: string; items: PageMeta[] };
export type Manifest = {
  app: 'open-scanner';
  version: number;
  createdAt: number;
  origin: string; // 만든 주소 (안내용)
  originals: boolean;
  settings: Record<string, string>;
  spaces: Space[];
  docs: DocMeta[];
};

/** 백업에 넣는 설정 (localStorage). 값은 가져올 때 다시 확인한다 */
const SETTINGS: Record<string, (v: string) => boolean> = {
  'os-filter': isFilter,
  'os-export': (v) => { try { const o = JSON.parse(v); return typeof o === 'object' && !!o; } catch { return false; } },
  'os-sort': (v) => v === 'date' || v === 'name',
  'os-auto': (v) => v === '0' || v === '1',
  'os-multi': (v) => v === '0' || v === '1',
  'os-book': (v) => v === '0' || v === '1',
};

/** 저장한 문서와 그 쪽들 (찍는 중인 쪽은 넣지 않는다) */
async function library() {
  const docs = await listDocs();
  const out: { doc: Doc; pages: Page[] }[] = [];
  for (const doc of docs) out.push({ doc, pages: doc.pageIds?.length ? await listPages(doc) : [] });
  return { spaces: await listSpaces(), docs: out };
}

/** 백업 크기 어림: 원본 사진을 넣을 때와 뺄 때 */
export async function backupSize() {
  const { spaces, docs } = await library();
  let base = 0, originals = 0;
  for (const { doc, pages } of docs) {
    base += doc.blob.size + (doc.thumb?.size ?? 0);
    for (const p of pages) { base += p.image.size + p.thumb.size; originals += p.original?.size ?? 0; }
  }
  return { spaces: spaces.length, docs: docs.length, base, originals };
}

/** 백업 파일을 만든다: open-scanner-backup-20261209-140501.zip */
export async function makeBackup(withOriginals: boolean): Promise<File> {
  const { spaces, docs } = await library();
  const files: { name: string; blob: Blob; time?: number }[] = [];
  const add = (name: string, blob: Blob, time?: number) => { files.push({ name, blob, time }); return name; };
  const metas: DocMeta[] = docs.map(({ doc, pages }) => {
    const { blob, thumb, ...rest } = doc;
    const t = doc.updatedAt ?? doc.createdAt;
    return {
      ...rest,
      blob: add(`docs/${doc.id}.pdf`, blob, t),
      thumb: thumb && add(`docs/${doc.id}-thumb.jpg`, thumb, t),
      items: pages.map((p) => {
        const { image, thumb: pt, original, ...meta } = p;
        return {
          ...meta,
          // 원본을 빼면 모서리(quad)도 뺀다: 원본 없이 맞춘 모서리는 쓸 데가 없다 (원본 사진 지우기와 같음)
          ...(withOriginals ? {} : { quad: undefined }),
          image: add(`pages/${p.id}.jpg`, image, p.createdAt),
          thumb: add(`pages/${p.id}-thumb.jpg`, pt, p.createdAt),
          original: withOriginals && original ? add(`pages/${p.id}-original.jpg`, original, p.createdAt) : undefined,
        };
      }),
    };
  });
  const settings: Record<string, string> = {};
  for (const k of Object.keys(SETTINGS)) { try { const v = localStorage.getItem(k); if (v !== null) settings[k] = v; } catch { /* 없음 */ } }
  const m: Manifest = { app: 'open-scanner', version: BACKUP_VERSION, createdAt: Date.now(), origin: location.host, originals: withOriginals, settings, spaces, docs: metas };
  files.push({ name: MANIFEST, blob: new Blob([JSON.stringify(m)], { type: 'application/json' }) });
  return new File([await zip(files)], timestampName('zip', 'open-scanner-backup'), { type: 'application/zip' });
}

/** 압축하지 않은(STORE) ZIP의 목록. 내용은 읽지 않고 잘라 낸 조각(Blob)만 돌려준다. */
export async function unzip(file: Blob): Promise<Map<string, Blob>> {
  const tailAt = Math.max(0, file.size - 22 - 0xffff);
  const tail = new DataView(await file.slice(tailAt).arrayBuffer());
  let e = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new BackupError('ZIP 파일이 아니에요.');
  const count = tail.getUint16(e + 10, true), cdSize = tail.getUint32(e + 12, true), cdOff = tail.getUint32(e + 16, true);
  const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const out = new Map<string, Blob>();
  for (let i = 0, p = 0; i < count; i++) {
    if (cd.getUint32(p, true) !== 0x02014b50) throw new BackupError('ZIP 파일이 깨졌어요.');
    const method = cd.getUint16(p + 10, true), size = cd.getUint32(p + 20, true);
    const n = cd.getUint16(p + 28, true), x = cd.getUint16(p + 30, true), c = cd.getUint16(p + 32, true), off = cd.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(cd.buffer, p + 46, n));
    p += 46 + n + x + c;
    if (name.endsWith('/')) continue;
    if (method !== 0) throw new BackupError('Open Scanner가 만든 백업이 아니에요. (다시 압축한 ZIP은 못 읽어요)');
    const lh = new DataView(await file.slice(off, off + 30).arrayBuffer());
    const start = off + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    out.set(name, file.slice(start, start + size));
  }
  return out;
}

export class BackupError extends Error {}

/** 예전 형식을 지금 형식으로. 앱보다 새 형식이면 거절한다. 다른 버전/주소의 데이터 모양 차이(공간이 없던 때의 문서 등)도 여기서 맞춘다. */
export function upgrade(raw: unknown): Manifest {
  const m = raw as Partial<Manifest> | null;
  if (!m || m.app !== 'open-scanner' || typeof m.version !== 'number') throw new BackupError('Open Scanner 백업 파일이 아니에요.');
  if (m.version > BACKUP_VERSION) throw new BackupError(`더 새 버전 앱에서 만든 백업이에요(형식 ${m.version}). 앱을 새로 고쳐 최신으로 만든 뒤 다시 가져와 주세요.`);
  if (m.version < 1) throw new BackupError(`읽을 수 없는 백업 형식이에요(형식 ${m.version}).`);
  // 형식 1: 지금 형식. (2가 생기면 여기서 1 → 2로 옮긴다)
  const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);
  const spaces: Space[] = (Array.isArray(m.spaces) ? m.spaces : []).filter((s) => s && typeof s.id === 'string').map((s) => ({
    id: s.id, name: str(s.name, '가져온 공간').slice(0, 24) || '가져온 공간', createdAt: Number(s.createdAt) || 0,
    color: /^#[0-9a-f]{6}$/i.test(str(s.color)) ? s.color : SPACE_COLORS[0],
    filter: isFilter(s.filter) ? s.filter : undefined, book: typeof s.book === 'boolean' ? s.book : undefined,
    prefix: s.prefix ? str(s.prefix).slice(0, 24) : undefined, quality: isQuality(s.quality) ? s.quality : undefined,
  }));
  const docs = (Array.isArray(m.docs) ? m.docs : []).filter((d) => d && typeof d.id === 'string' && typeof d.blob === 'string').map((d) => ({
    ...d,
    name: str(d.name, '가져온 문서'),
    spaceId: typeof d.spaceId === 'string' ? d.spaceId : DEFAULT_SPACE, // 공간이 없던 때(DB 3 이전)의 문서
    items: Array.isArray(d.items) ? d.items.filter((p) => p && typeof p.id === 'string' && typeof p.image === 'string' && typeof p.thumb === 'string') : [],
  }));
  const settings: Record<string, string> = {};
  for (const [k, v] of Object.entries(m.settings ?? {})) if (SETTINGS[k] && typeof v === 'string' && SETTINGS[k](v)) settings[k] = v;
  return { app: 'open-scanner', version: BACKUP_VERSION, createdAt: Number(m.createdAt) || 0, origin: str(m.origin), originals: !!m.originals, settings, spaces, docs };
}

export type Backup = { manifest: Manifest; files: Map<string, Blob>; duplicates: number };

/** 백업 파일을 연다 (내용은 아직 넣지 않는다). duplicates: 이미 보관함에 있는 문서 수 */
export async function openBackup(file: Blob): Promise<Backup> {
  const files = await unzip(file);
  const mf = files.get(MANIFEST);
  if (!mf) throw new BackupError('Open Scanner 백업 파일이 아니에요.');
  let raw: unknown;
  try { raw = JSON.parse(await mf.text()); } catch { throw new BackupError('백업 파일이 깨졌어요.'); }
  const manifest = upgrade(raw);
  const have = new Set((await listDocs()).map((d) => d.id));
  return { manifest, files, duplicates: manifest.docs.filter((d) => have.has(d.id)).length };
}

/**
 * 백업을 보관함에 넣는다. mode: skip(합치기, 같은 문서는 건너뛰기) · copy(합치기, 같은 문서는 사본으로) · replace(전부 바꾸기)
 * 설정은 전부 바꾸기일 때만 백업 것으로 바꾼다.
 */
export async function restoreBackup({ manifest: m, files }: Backup, mode: 'skip' | 'copy' | 'replace') {
  const blob = (name: string | undefined, type: string) => {
    const b = name ? files.get(name) : undefined;
    return b && b.slice(0, b.size, type);
  };
  if (mode === 'replace') {
    await clearLibrary();
    for (const [k, v] of Object.entries(m.settings)) { try { localStorage.setItem(k, v); } catch { /* 저장 불가 */ } }
  }
  // 공간: 같은 id면 지금 것을 쓰고, 같은 이름이면 그 공간에 합친다
  const now = mode === 'replace' ? [defaultSpace()] : await listSpaces();
  const to = new Map<string, string>();
  for (const s of m.spaces) {
    const same = now.find((x) => x.id === s.id) ?? now.find((x) => x.name === s.name);
    if (same && !(mode === 'replace' && same.id === s.id)) { to.set(s.id, same.id); continue; }
    await putSpace(s);
    now.push(s);
    to.set(s.id, s.id);
  }
  const have = new Set((await listDocs()).map((d) => d.id));
  let added = 0, skipped = 0, broken = 0;
  for (const d of m.docs) {
    const copy = have.has(d.id);
    if (copy && mode !== 'copy') { skipped++; continue; }
    const pdf = blob(d.blob, 'application/pdf');
    if (!pdf) { broken++; continue; }
    const ids = new Map(d.items.map((p) => [p.id, copy ? crypto.randomUUID() : p.id]));
    const pages: Page[] = [];
    for (const p of d.items) {
      const image = blob(p.image, 'image/jpeg'), thumb = blob(p.thumb, 'image/jpeg');
      if (!image || !thumb) continue;
      const original = blob(p.original, 'image/jpeg');
      const { image: _i, thumb: _t, original: _o, quad, ...meta } = p;
      pages.push({ ...meta, id: ids.get(p.id)!, image, thumb, ...(original ? { original, quad } : {}) });
    }
    const { items: _items, blob: _b, thumb: th, ...rest } = d;
    const doc: Doc = {
      ...rest,
      id: copy ? crypto.randomUUID() : d.id,
      name: copy ? `${d.name} (사본)` : d.name,
      spaceId: to.get(d.spaceId) ?? (now.some((s) => s.id === d.spaceId) ? d.spaceId : DEFAULT_SPACE),
      blob: pdf, size: pdf.size, thumb: blob(th, 'image/jpeg'),
      pages: d.pageIds ? pages.length : d.pages,
      pageIds: d.pageIds ? pages.map((p) => p.id) : undefined,
    };
    await putDocWithPages(doc, pages);
    added++;
  }
  return { added, skipped, broken };
}
