import { useEffect, useRef, useState } from 'react';
import { grabFrames } from './camera/grab';
import { useCamera } from './camera/useCamera';
import { DocSheet } from './components/DocSheet';
import { Editor } from './components/Editor';
import { Icon } from './components/icons';
import { ExportSheet } from './components/Export';
import { Library } from './components/Library';
import { SendToPc } from './components/SendToPc';
import { Onboarding, useOnboarding } from './components/Onboarding';
import { Settings } from './components/Settings';
import { Sheet } from './components/Sheet';
import { SpaceEditor, SpacePicker, spacePrefix } from './components/Spaces';
import { scan } from './scan/client';
import { defaultQuad, splitQuad, type Point, type Quad, type Split } from './scan/detect';
import { FILTERS, isFilter, type Filter } from './scan/enhance';
import { useAutoCapture, type AutoState } from './scan/useAutoCapture';
import type { Warn } from './scan/quality';
import { detectText, useLiveQuad } from './scan/useLiveQuad';
import { isQuality, makePdf } from './export';
import { markChangesSeen, unseenChanges } from './changelog';
import { ChangesSheet } from './components/Changes';
import { applyUpdate, useUpdateWaiting } from './update';
import { addPage, DEFAULT_SPACE, defaultSpace, deleteDocRecord, deleteDocs, getPage, getPages, listDocs, listPages, listSpaces, purgeTrash, putDoc, putSpace, restorePages, trashPages, type Doc, type Page, type Space } from './store';
import { rotateJpeg } from './utils/image';
import { timestampName } from './utils/share';

const STACK_FRAMES = 4; // 겹쳐 찍기 장수. ponytail: iPhone에서 느리거나 메모리가 부족하면 3으로

type Thumb = { id: string; url: string; warn?: boolean };
const toThumb = (p: Page): Thumb => ({ id: p.id, url: URL.createObjectURL(p.thumb), warn: !!p.dewarpFail });
const UNDO_MS = 6000; // 지운 쪽을 되돌릴 수 있는 시간
const DRAG_PRESS_MS = 350; // 썸네일을 이만큼 누르고 있으면 끌어서 순서를 바꾼다
const STRIP_GAP = 8; // 썸네일 사이 간격 (styles.css의 .review-strip gap)
/** 쪽을 고쳤지만 아직 PDF를 다시 만들지 못한 문서의 id. 고치는 도중 앱이 꺼지면 다음 실행 때 맞춘다. */
const STALE = 'os-stale';
const stale = (id: string | null) => { try { if (id) localStorage.setItem(STALE, id); else localStorage.removeItem(STALE); } catch { /* 저장 불가 */ } };

/** 쪽들로 PDF를 만들어 문서에 담는다 (보관함에 쓰는 것은 부른 쪽이) */
async function withPdf<T extends Omit<Doc, 'pages' | 'size' | 'blob'>>(base: T, pages: Page[]): Promise<Doc> {
  const blob = await makePdf(pages);
  return { ...base, pages: pages.length, size: blob.size, blob, thumb: pages[0]?.thumb, pageIds: pages.map((p) => p.id) };
}

/** 지난번에 고치다 꺼진 문서가 있으면 지금 쪽들로 PDF를 다시 만든다 */
async function repairStale() {
  let id: string | null = null;
  try { id = localStorage.getItem(STALE); } catch { /* 읽기 불가 */ }
  const doc = id && (await listDocs()).find((d) => d.id === id);
  if (doc) {
    const pages = await listPages(doc);
    if (pages.length) await putDoc(await withPdf({ ...doc, updatedAt: Date.now() }, pages));
  }
  stale(null);
}
/** 모서리 맞추기 중인 사진. id가 있으면 이미 저장된 페이지를 다시 보정하는 중. */
type Editing = {
  original: Blob; width: number; height: number; quad: Quad; filter: Filter;
  id?: string; createdAt?: number; fromFile?: boolean; rotate?: number;
  warn?: Warn | null; // 셔터 사진이 흔들렸거나 빛 반사가 있음 → 모서리 맞추기 화면 위에 배너
  split?: Split | null; // 책: 두 쪽 나누는 선
  dewarp?: boolean; // 책: 휜 페이지 펴기 (undefined면 스위치 숨김)
  missed?: 'live' | 'none'; // 사진에서 모서리를 못 찾음: 화면에 보이던 테두리를 썼다 / 기본 사각형을 썼다
};

const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
/** 책등을 못 찾았을 때: 위·아래 변의 가운데 */
const midSplit = (q: Quad): Split => [mid(q[0], q[1]), mid(q[3], q[2])];

let lastOrder = 0;
const nextOrder = () => (lastOrder = Math.max(Date.now(), lastOrder + 1));

/** 원근 보정 + 필터(Worker) → (돌려 둔 페이지면 다시 돌려) 저장. 원본과 설정도 남겨 나중에 다시 보정할 수 있게 한다. */
async function processAndSave(e: { original: Blob; id?: string; createdAt?: number; rotate?: number }, quad: Quad, filter: Filter, dewarp?: boolean): Promise<Page> {
  const r = await scan.process(e.original, quad, filter, !!dewarp);
  const q = e.rotate ?? 0;
  const page: Page = {
    id: e.id ?? crypto.randomUUID(),
    createdAt: e.createdAt ?? nextOrder(),
    width: q % 2 ? r.height : r.width, height: q % 2 ? r.width : r.height,
    image: await rotateJpeg(r.image, q), thumb: await rotateJpeg(r.thumb, q, 0.8),
    original: e.original, quad, filter, dewarp, dewarpFail: r.dewarpFail, rotate: q || undefined,
  };
  await addPage(page);
  navigator.storage?.persist?.().catch(() => {});
  return page;
}

/** 브라우저에 남겨 두는 설정. 저장이 막혀 있어도 동작한다. */
function useStored(key: string, initial: string) {
  const [v, setV] = useState(() => {
    try { return localStorage.getItem(key) ?? initial; } catch { return initial; }
  });
  const set = (x: string) => {
    try { localStorage.setItem(key, x); } catch { /* 저장 불가: 이번 실행에만 적용 */ }
    setV(x);
  };
  return [v, set] as const;
}
/** 켜기/끄기 설정 */
function useSetting(key: string, initial: boolean) {
  const [v, set] = useStored(key, initial ? '1' : '0');
  return [v === '1', (x: boolean) => set(x ? '1' : '0')] as const;
}

/** 새 페이지에 먼저 쓰는 필터 (설정에서 고른다) */
function useDefaultFilter() {
  const [v, setV] = useState<Filter>(() => {
    try { const s = localStorage.getItem('os-filter'); return isFilter(s) ? s : 'sharp'; } catch { return 'sharp'; }
  });
  const set = (x: Filter) => {
    try { localStorage.setItem('os-filter', x); } catch { /* 저장 불가: 이번 실행에만 적용 */ }
    setV(x);
  };
  return [v, set] as const;
}

const AUTO_HINT: Record<AutoState, string> = {
  off: '',
  searching: '문서를 비춰 주세요',
  holding: '그대로 멈춰 주세요',
  waiting: '찍었어요 · 다음 장으로 넘겨 주세요',
};


type Viewing = { id: string; url: string; index: number; note?: string; filter?: Filter; original: boolean /* 촬영 원본이 남아 있나 */ };
/**
 * 방금 지운 쪽들. 저장소에는 '지움 표시'만 해 두고(앱이 꺼져도 남는다), 되돌릴 시간이 지나면 실제로 지운다.
 * moved가 있으면 지운 게 아니라 새 문서로 옮긴 것(사진 옮기기·합치기): 되돌리면 만든 문서를 없애고 restore 문서들을 되살린다.
 * ctx: 그때 다루던 문서(id, 새 문서면 null). 지금도 같은 문서일 때만 쪽 목록에 다시 끼워 넣는다.
 */
type Removed = {
  items: { t: Thumb; index: number }[]; label: string; ctx?: string | null;
  moved?: { created: Doc; restore: Doc[]; drop: boolean /* 만든 문서의 쪽까지 지운다(복제해 만든 쪽) */ };
};
/** 보관함에서 어느 화면을 보고 있었나 (view: 연 공간, null이면 공간 목록) */
type LibView = { view: string | null };

export default function App() {
  const { videoRef, ready, error, size, onLoaded, torch, setTorch, retry: retryCamera } = useCamera();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [queue, setQueue] = useState<File[]>([]); // 한 장씩 확인할 남은 사진
  const [importing, setImporting] = useState<File[] | null>(null); // 여러 장 불러오기 방법 고르는 중
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const [tool, setTool] = useState<'filter' | null>(null); // 검토 화면에서 펼친 도구
  const [saved, setSaved] = useState<{ doc: Doc; kept: boolean } | null>(null); // 방금 만든 PDF 시트
  const [library, setLibrary] = useState<LibView | null>(null);
  const [spaces, setSpaces] = useState<Space[]>(() => [defaultSpace()]);
  const [spaceId, setSpaceId] = useStored('os-space', DEFAULT_SPACE);
  const [picker, setPicker] = useState<Record<string, number> | null>(null); // 공간 고르기 시트 (공간별 문서 수)
  const [newSpace, setNewSpace] = useState(false);
  // 보관함에서 다시 연 문서. null이면 새 문서를 찍는 중. 쪽 목록(thumbs)은 늘 '지금 다루는 문서'의 것이다.
  const [openDoc, setOpenDoc] = useState<Doc | null>(null);
  const backTo = useRef<LibView | null>(null); // 연 문서를 닫으면 돌아갈 보관함 화면. 쪽 추가하러 카메라로 나오면 null
  const dirty = useRef(false); // 연 문서의 쪽이 바뀌어 PDF를 다시 만들어야 하나
  const [undo, setUndo] = useState<Removed | null>(null);
  const undoRef = useRef<Removed | null>(null);
  const [discarding, setDiscarding] = useState(false); // 찍던 새 문서를 통째로 버릴지 묻는 중
  const [picking, setPicking] = useState<Set<string> | null>(null); // 검토 화면에서 사진 고르는 중 (고른 순서)
  const [pickSheet, setPickSheet] = useState<'move' | 'newSpace' | 'export' | null>(null);
  const [pcFiles, setPcFiles] = useState<File[] | null>(null);
  const [pickCounts, setPickCounts] = useState<Record<string, number>>({});
  const [libKey, setLibKey] = useState(0); // 되돌리기로 문서가 바뀌면 보관함을 다시 읽게
  const [auto, setAuto] = useSetting('os-auto', false);
  const [multi, setMulti] = useSetting('os-multi', false);
  const [book, setBook] = useSetting('os-book', false);
  const [defaultFilter, setDefaultFilter] = useDefaultFilter();
  const [settings, setSettings] = useState(false);
  const [onboarding, finishOnboarding] = useOnboarding();
  const [changes, setChanges] = useState(() => unseenChanges(onboarding)); // 업데이트 뒤 처음 열 때 보여 줄 바뀐 점
  const updateWaiting = useUpdateWaiting();
  const [updateClosed, setUpdateClosed] = useState(false); // 이번 버전 알림을 닫았다
  const overlay = !!(editing || viewing || importing || saved || library || onboarding || picker || newSpace || settings);
  const { quad: liveQuad, motion, status: detect, retry: retryDetect, hint: liveHint } = useLiveQuad(videoRef, ready && !overlay, book);
  const [thumbs, setThumbs] = useState<Thumb[]>([]);
  const thumbsRef = useRef(thumbs);
  thumbsRef.current = thumbs;
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState<string | null>(null);
  const [shots, setShots] = useState(0); // 셔터 번쩍임 다시 그리기용
  const fileRef = useRef<HTMLInputElement>(null);
  const stackRef = useRef<HTMLButtonElement>(null);
  const viewerRef = useRef<HTMLElement>(null);
  const reviewStripRef = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const chosen = spaces.find((s) => s.id === spaceId) ?? spaces[0];
  /** 지금 찍는 쪽이 들어갈 공간: 연 문서가 있으면 그 문서의 공간 */
  const space = (openDoc && spaces.find((s) => s.id === openDoc.spaceId)) || chosen;
  /** 새로 찍는 쪽의 필터: 공간 기본값(필터 이름) → 설정의 앱 기본 필터(없으면 선명) */
  const newFilter = (): Filter => (isFilter(space.filter) ? space.filter : defaultFilter);
  const stream = (videoRef.current?.srcObject as MediaStream | null) ?? null;

  const reloadSpaces = () => listSpaces().then(setSpaces);

  useEffect(() => {
    // 지난번에 지우고 되돌리지 않은 채 꺼졌으면 그 쪽부터 정리한다 (그 뒤에 쪽 목록·PDF를 맞춘다)
    purgeTrash().catch(() => {}).then(() => {
      listPages().then((ps) => setThumbs(ps.map(toThumb))).catch(() => setMessage('저장된 페이지를 불러오지 못했습니다.'));
      repairStale().catch(() => {});
    });
    reloadSpaces().catch(() => {});
  }, []);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 2500);
    return () => clearTimeout(t);
  }, [message]);

  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(flushUndo, UNDO_MS);
    return () => clearTimeout(t);
  }, [undo]);

  // 앱을 떠나면 되돌리기는 끝: 표시해 둔 쪽을 실제로 지운다 (여기서 못 지워도 지움 표시가 남아 다음에 켤 때 지운다)
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') flushUndo(); };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, []);

  function hold(r: Removed) { undoRef.current = r; setUndo(r); }
  /** 되돌릴 시간이 지났거나 쪽 목록을 확정해야 할 때: 지움 표시해 둔 쪽을 실제로 지운다 */
  async function flushUndo() {
    const u = undoRef.current;
    if (!u) return;
    undoRef.current = null;
    setUndo(null);
    u.items.forEach(({ t }) => URL.revokeObjectURL(t.url));
    if (u.moved) return; // 옮긴 쪽은 새 문서에 있다
    await purgeTrash(u.items.map(({ t }) => t.id)).catch(() => {}); // 실패해도 지움 표시가 남아 다음에 켤 때 지운다
  }

  /** 한 번에 하나의 무거운 작업만. 진행 중이면 false. */
  async function exclusive(fn: () => Promise<void>, fail: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await fn(); } catch { setMessage(fail); } finally { busyRef.current = false; setBusy(false); }
  }

  /** 새 페이지가 카메라 화면 가운데에서 셔터 옆 더미로 날아간다. */
  function fly(url: string) {
    const to = stackRef.current?.getBoundingClientRect(), from = viewerRef.current?.getBoundingClientRect();
    if (!to || !from || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const img = document.createElement('img');
    img.src = url;
    img.className = 'fly';
    const w = from.width * 0.55, h = w * 1.3;
    Object.assign(img.style, { left: `${from.left + (from.width - w) / 2}px`, top: `${from.top + (from.height - h) / 2}px`, width: `${w}px`, height: `${h}px` });
    document.body.appendChild(img);
    const dx = to.left + to.width / 2 - (from.left + from.width / 2), dy = to.top + to.height / 2 - (from.top + from.height / 2);
    const k = to.width / w;
    img.animate(
      [{ transform: 'none', opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(${k}) rotate(-6deg)`, opacity: 0.9 }],
      { duration: 480, easing: 'cubic-bezier(.2,.8,.2,1)' },
    ).finished.finally(() => img.remove());
  }

  /** 연 문서의 쪽이 바뀌었다: 닫을 때 PDF를 다시 만든다 */
  const touch = () => { if (openDoc) { dirty.current = true; stale(openDoc.id); } };

  /** 쪽 목록을 다른 문서의 것으로 바꾼다 */
  function swapThumbs(pages: Page[]) {
    const list = pages.map(toThumb);
    setThumbs((old) => { old.forEach((t) => URL.revokeObjectURL(t.url)); return list; });
    return list;
  }

  function showThumb(p: Page) {
    const t = toThumb(p);
    touch();
    if (p.dewarpFail) setMessage(`휜 페이지 펴기 실패(${p.dewarpFail}) · 원근 보정만 했어요`);
    setThumbs((ts) => {
      const i = ts.findIndex((x) => x.id === p.id);
      if (i < 0) { if (!viewing) fly(t.url); return [...ts, t]; }
      URL.revokeObjectURL(ts[i].url);
      return ts.map((x, j) => (j === i ? t : x));
    });
  }

  async function capture() {
    setShots((n) => n + 1);
    const r = await scan.capture(await grabFrames(videoRef.current!, multi ? STACK_FRAMES : 1), book);
    if (multi) setMessage(r.used > 1 ? `겹쳐 찍기: ${r.total}장 중 ${r.used}장 사용` : '흔들림이 커서 한 장만 썼어요');
    return r;
  }

  /**
   * 셔터 사진에서 모서리를 못 찾았을 때 대신 쓸, 셔터를 누를 때 화면에 보이던 테두리(실시간 인식, 비디오 좌표 → 사진 좌표).
   * 흰 종이가 은색 노트북 위에 있는 것처럼 대비가 낮은 장면은 프레임마다 잡혔다 놓쳤다 한다. 화면에서 테두리를 보고 눌렀는데
   * 셔터 사진 한 장에서 놓치면 기본 사각형으로 떨어졌다(제보: 연달아 찍던 2번째 장). 사진 크기가 다르면 비율로 맞춘다.
   */
  const seenQuad = (seen: Quad | null, r: { width: number; height: number }): Quad | null =>
    seen && size ? (seen.map((p) => ({ x: p.x * r.width / size.w, y: p.y * r.height / size.h })) as Quad) : null;

  const shoot = () => exclusive(async () => {
    if (!ready) return;
    const seen = liveQuad;
    const r = await capture();
    // 흔들림·빛 반사는 모서리 맞추기 화면 위 배너로 알리고, 다시 찍을지는 사용자가 고른다
    setEditing({ ...editingFor({ ...r, quad: r.quad ?? seenQuad(seen, r) }, r.original, false, !r.quad && !!seen), warn: r.warn });
  }, '촬영하지 못했습니다.');

  /** 찾은 결과로 모서리 맞추기 상태를 만든다. 책 모드면 나누는 선과 펴기를 켠다. live: 사진에서는 못 찾아 화면에 보이던 테두리를 썼다 */
  function editingFor(r: { width: number; height: number; quad: Quad | null; split: Split | null }, original: Blob, fromFile: boolean, live = false): Editing {
    const quad = r.quad ?? defaultQuad(r.width, r.height, fromFile ? 0 : 0.08);
    return {
      original, width: r.width, height: r.height, quad, filter: newFilter(), fromFile,
      missed: live ? 'live' : r.quad ? undefined : 'none',
      ...(book ? { split: r.split ?? midSplit(quad), dewarp: true } : {}),
    };
  }

  /** 확인 없이 저장 (자동 촬영, 여러 장 자동 보정). 책이면 두 쪽으로 나눠 편다. */
  async function saveAuto(original: Blob, quad: Quad, split: Split | null) {
    const quads = book ? splitQuad(quad, split ?? midSplit(quad)) : [quad];
    for (const q of quads) showThumb(await processAndSave({ original }, q, newFilter(), book || undefined));
  }

  // 자동 촬영은 모서리 확인 없이 바로 보정해 추가한다. 어긋나면 검토 화면에서 고친다.
  // 흔들렸으면 저장하지 않고 false: 다시 멈추면 찍는다.
  const autoShoot = async () => {
    let ok = true;
    await exclusive(async () => {
      if (!ready || overlay) return;
      const seen = liveQuad;
      const r = await capture();
      const quad = r.quad ?? seenQuad(seen, r); // 자동 촬영은 화면에서 테두리가 멈춰 있을 때만 찍으므로 보통 있다
      if (!quad) { setMessage('문서를 놓쳤어요. 다시 비춰 주세요.'); return; }
      if (r.warn === 'blur') { ok = false; setMessage('흔들렸어요 · 다시 찍을게요'); return; }
      await saveAuto(r.original, quad, r.split);
    }, '자동 촬영하지 못했습니다.');
    return ok;
  };
  const autoState = useAutoCapture(liveQuad, size, auto && ready && !overlay, motion, autoShoot);

  async function editFile(f: File) {
    setEditing(editingFor(await scan.find(f, book), f, true));
  }

  function chooseFiles(files: FileList | null) {
    const list = Array.from(files ?? []);
    if (fileRef.current) fileRef.current.value = '';
    if (list.length === 1) exclusive(() => editFile(list[0]), '사진을 불러오지 못했습니다.');
    else if (list.length > 1) setImporting(list);
  }

  const importOneByOne = (list: File[]) => exclusive(async () => {
    setImporting(null);
    setQueue(list.slice(1));
    await editFile(list[0]);
  }, '사진을 불러오지 못했습니다.');

  const importAuto = (list: File[]) => exclusive(async () => {
    setImporting(null);
    let missed = 0;
    for (const [i, f] of list.entries()) {
      setMessage(`자동 보정 중 ${i + 1}/${list.length}`);
      const r = await scan.find(f, book);
      if (!r.quad) missed++;
      await saveAuto(f, r.quad ?? defaultQuad(r.width, r.height, 0), r.split);
    }
    setMessage(missed ? `${list.length}장 추가 · ${missed}장은 문서를 못 찾아 사진 전체를 썼어요` : `${list.length}장 추가했어요`);
  }, '사진을 불러오지 못했습니다.');

  /** 모서리 맞추기를 닫고, 한 장씩 확인 중이면 다음 사진을 연다. 그사이 다른 편집이 열렸으면 그대로 둔다. */
  async function nextEdit(done: Editing | null) {
    const [next, ...rest] = queue;
    setQueue(rest);
    if (next) await exclusive(() => editFile(next), '사진을 불러오지 못했습니다.');
    else setEditing((cur) => (cur === done ? null : cur));
  }

  /** 검토 중인 페이지 이미지를 새 결과로 바꾼다 */
  function refreshViewing(page: Page) {
    setViewing((v) => {
      if (v?.id !== page.id) return v;
      URL.revokeObjectURL(v.url);
      return { ...v, url: URL.createObjectURL(page.image), note: page.dewarpFail, filter: page.filter, original: !!page.original };
    });
  }

  async function confirmEdit(quad: Quad, filter: Filter, opts: { split: Split | null; dewarp: boolean }) {
    if (!editing) return;
    const dewarp = editing.dewarp === undefined ? undefined : opts.dewarp;
    try {
      const quads = opts.split ? splitQuad(quad, opts.split) : [quad];
      for (const q of quads) {
        const page = await processAndSave(editing, q, filter, dewarp);
        showThumb(page);
        refreshViewing(page);
      }
      await nextEdit(editing);
    } catch {
      setMessage('보정하지 못했습니다.');
    }
  }

  /** 검토 화면에서 index번째 쪽을 연다. list: 방금 바꾼 쪽 목록(아직 화면에 반영되기 전일 때) */
  async function open(index: number, list = thumbs) {
    if (viewing && viewing.index === index && viewing.id === list[index]?.id) return; // 이미 보고 있는 쪽
    const page = list[index] && await getPage(list[index].id);
    if (!page) return;
    setViewing((v) => {
      if (v) URL.revokeObjectURL(v.url);
      return { id: page.id, index, url: URL.createObjectURL(page.image), note: page.dewarpFail, filter: page.filter, original: !!page.original };
    });
    requestAnimationFrame(() => reviewStripRef.current?.children[index]?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }));
  }

  function close() {
    if (viewing) URL.revokeObjectURL(viewing.url);
    setViewing(null);
    setTool(null);
    setPicking(null);
    setPickSheet(null);
  }

  async function reedit() {
    if (!viewing) return;
    setTool(null);
    const page = await getPage(viewing.id);
    if (!page) return;
    const original = page.original ?? page.image;
    // 원본이 없는 쪽(원본을 지웠거나 M1에서 찍음): 보정된 사진 전체를 원본 삼아 자르기만 한다. 필터는 이미 입혀져 있으니 '원본'으로 둔다.
    const { width: w, height: h } = page.original ? await scan.find(original) : page;
    setEditing({
      original, width: w, height: h, id: page.id, createdAt: page.createdAt, rotate: page.original ? page.rotate : 0,
      quad: (page.original && page.quad) || defaultQuad(w, h, 0), filter: (page.original && page.filter) || 'original',
      dewarp: page.original ? page.dewarp ?? (book ? false : undefined) : undefined,
    });
  }

  /** 검토 화면: 필터만 바꿔 다시 보정 (모서리는 그대로) */
  const refilter = (filter: Filter) => exclusive(async () => {
    if (!viewing) return;
    const page = await getPage(viewing.id);
    if (!page?.original || !page.quad || page.filter === filter) return;
    const n = await processAndSave({ ...page, original: page.original }, page.quad, filter, page.dewarp);
    showThumb(n);
    refreshViewing(n);
  }, '필터를 바꾸지 못했습니다.');

  const rotate = () => exclusive(async () => {
    if (!viewing) return;
    const page = await getPage(viewing.id);
    if (!page) return;
    const n: Page = {
      ...page, width: page.height, height: page.width, rotate: ((page.rotate ?? 0) + 1) % 4,
      image: await rotateJpeg(page.image, 1), thumb: await rotateJpeg(page.thumb, 1, 0.8),
    };
    await addPage(n);
    showThumb(n);
    refreshViewing(n);
  }, '돌리지 못했습니다.');

  /**
   * from번째 쪽을 to번째 자리로 옮긴다. 순서는 createdAt이라, 옮긴 쪽 하나만 새 이웃 사이의 값으로 고쳐 쓴다.
   * 같은 틈에서 수십 번 옮겨 사이 값이 더 안 나오면 전체를 다시 매긴다.
   */
  const reorder = (from: number, to: number) => exclusive(async () => {
    const list = [...thumbsRef.current];
    if (from === to || !list[from] || to < 0 || to >= list.length) return;
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved);
    const key = (t?: Thumb) => (t ? getPage(t.id).then((p) => p?.createdAt) : undefined);
    const [page, a, b] = await Promise.all([getPage(moved.id), key(list[to - 1]), key(list[to + 1])]);
    if (!page) return;
    const k = a !== undefined && b !== undefined ? (a + b) / 2 : a !== undefined ? a + 1 : b! - 1;
    if (a !== undefined && b !== undefined && !(a < k && k < b)) {
      const base = nextOrder(), pages = new Map((await getPages(list.map((t) => t.id))).map((p) => [p.id, p]));
      for (const [n, t] of list.entries()) { const p = pages.get(t.id); if (p) await addPage({ ...p, createdAt: base + n }); }
      lastOrder = base + list.length;
    } else await addPage({ ...page, createdAt: k });
    touch();
    setThumbs(list);
    setViewing((v) => v && { ...v, index: Math.max(0, list.findIndex((t) => t.id === v.id)) }); // 보고 있던 쪽을 따라간다
  }, '순서를 바꾸지 못했습니다.');

  const move = (dir: -1 | 1) => viewing && reorder(viewing.index, viewing.index + dir);

  // 썸네일을 길게 눌러 끌어 순서 바꾸기
  const [drag, setDrag] = useState<{ from: number; over: number; dx: number; w: number } | null>(null);
  const dragRef = useRef<{ id: number; x0: number; y0: number; from: number; over: number; active: boolean; timer: number; mids: number[]; scroll0: number } | null>(null);
  const dragged = useRef(false); // 방금 끌어 놓았다: 뒤따르는 click으로 쪽이 열리지 않게

  function dragStart(e: React.PointerEvent, from: number) {
    if (busy || thumbs.length < 2 || (e.pointerType === 'mouse' && e.button !== 0)) return;
    dragStop();
    const strip = reviewStripRef.current!, id = e.pointerId;
    const d = {
      id, x0: e.clientX, y0: e.clientY, from, over: from, active: false, mids: [] as number[], scroll0: 0,
      timer: window.setTimeout(() => {
        d.active = true;
        d.scroll0 = strip.scrollLeft;
        const kids = [...strip.children].slice(0, thumbsRef.current.length).map((c) => c.getBoundingClientRect());
        d.mids = kids.map((r) => r.left + r.width / 2);
        try { strip.setPointerCapture(id); } catch { /* 이미 끝난 터치 */ }
        navigator.vibrate?.(10);
        setDrag({ from, over: from, dx: 0, w: kids[from].width + STRIP_GAP });
      }, DRAG_PRESS_MS),
    };
    dragRef.current = d;
  }
  function dragMove(e: React.PointerEvent) {
    const d = dragRef.current, strip = reviewStripRef.current;
    if (!d || !strip || e.pointerId !== d.id) return;
    if (!d.active) { // 누른 채 움직였다: 끌기가 아니라 줄 넘기기
      if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > 8) dragStop();
      return;
    }
    // 가장자리에 닿으면 줄을 넘긴다. ponytail: 손가락이 움직일 때만 넘어간다. 쪽이 아주 많아 불편하면 rAF로 계속 넘기기
    const box = strip.getBoundingClientRect();
    if (e.clientX < box.left + 36) strip.scrollLeft -= 14;
    else if (e.clientX > box.right - 36) strip.scrollLeft += 14;
    const dx = e.clientX - d.x0 + (strip.scrollLeft - d.scroll0);
    const mid = d.mids[d.from] + dx;
    let over = d.from;
    d.mids.forEach((m, j) => {
      if (j < d.from && mid < m) over = Math.min(over, j);
      if (j > d.from && mid > m) over = Math.max(over, j);
    });
    d.over = over;
    setDrag((g) => g && { ...g, over, dx });
  }
  function dragStop() {
    const d = dragRef.current;
    if (d) clearTimeout(d.timer);
    dragRef.current = null;
    setDrag(null);
    return d;
  }
  function dragEnd(e: React.PointerEvent) {
    if (dragRef.current?.id !== e.pointerId) return;
    const d = dragStop();
    if (!d?.active) return;
    dragged.current = true;
    setTimeout(() => { dragged.current = false; }, 50);
    reorder(d.from, d.over);
  }
  /** 끄는 동안 썸네일들이 비켜나는 거리 */
  const dragShift = (i: number) => (!drag ? undefined
    : i === drag.from ? `translateX(${drag.dx}px) scale(1.08)`
      : drag.from < drag.over && i > drag.from && i <= drag.over ? `translateX(${-drag.w}px)`
        : drag.over < drag.from && i >= drag.over && i < drag.from ? `translateX(${drag.w}px)` : undefined);

  // 끄는 동안에는 줄이 손가락을 따라 스크롤되지 않게 한다 (iOS는 touchmove를 막아야 한다)
  const reviewing = !!viewing && tool !== 'filter';
  useEffect(() => {
    const strip = reviewStripRef.current;
    if (!strip) return;
    const hold = (e: TouchEvent) => { if (dragRef.current?.active) e.preventDefault(); };
    strip.addEventListener('touchmove', hold, { passive: false });
    return () => strip.removeEventListener('touchmove', hold);
  }, [reviewing]);

  // 처음 여러 쪽을 검토할 때 한 번: 끌어서 순서를 바꿀 수 있다고 알린다
  useEffect(() => {
    if (!reviewing || thumbs.length < 2) return;
    try {
      if (localStorage.getItem('os-hint-drag')) return;
      localStorage.setItem('os-hint-drag', '1');
    } catch { return; }
    setMessage('썸네일을 길게 눌러 끌면 순서를 바꿀 수 있어요');
  }, [reviewing, thumbs.length]);

  /** 쪽 삭제: 바로 사라지되 몇 초 동안 되돌릴 수 있다 */
  const remove = () => exclusive(async () => {
    if (!viewing) return;
    const { id, index } = viewing;
    if (openDoc && thumbs.length === 1) { setMessage('마지막 쪽은 지울 수 없어요. 문서를 지우려면 보관함에서 지워 주세요.'); return; }
    await flushUndo(); // 앞서 지운 쪽은 이제 확정
    const t = thumbs.find((x) => x.id === id);
    if (!t) return;
    await trashPages([id]);
    touch();
    const rest = thumbs.filter((x) => x.id !== id);
    setThumbs(rest);
    setMessage(null);
    hold({ items: [{ t, index }], label: `${index + 1}쪽을 지웠어요` });
    if (!rest.length) return close();
    await open(Math.min(index, rest.length - 1), rest);
  }, '지우지 못했습니다.');

  /** 찍던 새 문서를 통째로 버린다 (저장한 문서에는 쓰지 않는다) */
  const discardAll = () => exclusive(async () => {
    setDiscarding(false);
    await flushUndo();
    const items = thumbsRef.current.map((t, index) => ({ t, index }));
    if (!items.length) return;
    await trashPages(items.map(({ t }) => t.id));
    setThumbs([]);
    close();
    setMessage(null);
    hold({ items, label: `${items.length}쪽을 버렸어요` });
  }, '버리지 못했습니다.');

  const undoRemove = () => exclusive(async () => {
    const u = undoRef.current;
    if (!u) return;
    undoRef.current = null;
    setUndo(null);
    if (u.moved) {
      const { created, restore, drop } = u.moved;
      await (drop ? deleteDocs([created]) : deleteDocRecord(created.id));
      for (const d of restore) await putDoc(d);
      setLibKey((k) => k + 1);
      if (openDoc?.id === created.id) { // 합쳐서 연 문서를 보는 중: 보관함으로 돌아간다
        const back = backTo.current;
        await abandonDoc();
        if (back) setLibrary(back);
      }
      if ((openDoc?.id ?? null) !== u.ctx || !u.items.length) return; // 그 문서를 이미 떠났다
    } else await restorePages(u.items.map(({ t }) => t.id));
    touch();
    const list = [...thumbsRef.current];
    for (const { t, index } of u.items) list.splice(Math.min(index, list.length), 0, t);
    setThumbs(list);
    if (viewing) await open(u.items[0].index, list);
  }, '되돌리지 못했습니다.');

  /** 연 문서에서 저장하지 않고 손을 뗀다 (되돌리기 대기를 확정하지 않는다) */
  async function abandonDoc() {
    close();
    setOpenDoc(null);
    backTo.current = null;
    dirty.current = false;
    stale(null);
    swapThumbs(await listPages());
  }

  /** 고른 사진(검토 화면 순서대로) */
  const pickedThumbs = () => thumbsRef.current.map((t, index) => ({ t, index })).filter(({ t }) => picking?.has(t.id));
  /** 고른 사진으로 만든 임시 문서 (내보내기용, 저장하지 않는다) */
  const pickedDoc = (): Doc => {
    const ids = pickedThumbs().map(({ t }) => t.id);
    return { id: `pick:${ids.join(',')}`, spaceId: space.id, name: openDoc?.name ?? timestampName('pdf', spacePrefix(space)).replace(/\.pdf$/, ''), createdAt: Date.now(), pages: ids.length, size: 0, blob: undefined as unknown as Blob, pageIds: ids };
  };

  /** 고른 사진을 지운다 (되돌리기 가능) */
  const removePicked = () => exclusive(async () => {
    const items = pickedThumbs();
    if (!items.length) return;
    if (openDoc && items.length === thumbs.length) { setMessage('모든 쪽은 지울 수 없어요. 문서를 지우려면 보관함에서 지워 주세요.'); return; }
    await flushUndo();
    await trashPages(items.map(({ t }) => t.id));
    touch();
    const rest = thumbsRef.current.filter((x) => !picking!.has(x.id));
    setThumbs(rest);
    setPicking(null);
    setMessage(null);
    hold({ items, label: `${items.length}쪽을 지웠어요` });
    if (!rest.length) return close();
    await open(Math.min(viewing?.index ?? 0, rest.length - 1), rest);
  }, '지우지 못했습니다.');

  /**
   * 고른 사진을 target 공간의 새 문서로 옮긴다(같은 공간이면 떼어내기). 원래 문서에서는 빠지고, 다 빠지면 원래 문서는 지운다.
   * 쪽 기록은 그대로 두고 문서의 쪽 목록(pageIds)만 바꾸므로, 되돌리면 문서 기록만 되돌리면 된다.
   */
  const movePicked = (target: Space) => exclusive(async () => {
    const items = pickedThumbs();
    if (!items.length) return;
    setPickSheet(null);
    await flushUndo();
    const ids = items.map(({ t }) => t.id);
    const base = openDoc?.name ?? timestampName('pdf', spacePrefix(space)).replace(/\.pdf$/, '');
    const created = await withPdf({ id: crypto.randomUUID(), spaceId: target.id, name: `${base} 일부`, createdAt: Date.now() }, await getPages(ids));
    await putDoc(created);
    const rest = thumbsRef.current.filter((x) => !picking!.has(x.id));
    const from = openDoc;
    if (from) {
      if (rest.length) {
        const kept = { ...from, pageIds: rest.map((t) => t.id) };
        await putDoc(kept);
        setOpenDoc(kept);
        touch();
      } else await deleteDocRecord(from.id);
    }
    setPicking(null);
    setMessage(null);
    hold({ items, ctx: from?.id ?? null, moved: { created, restore: from ? [from] : [], drop: false }, label: `${ids.length}쪽을 ‘${target.name}’ 새 문서로 옮겼어요` });
    if (rest.length) {
      setThumbs(rest);
      await open(Math.min(viewing?.index ?? 0, rest.length - 1), rest);
      return;
    }
    // 다 옮겼다: 원래 문서는 없어졌으니 그 문서에서 나온다
    const back = backTo.current;
    if (from) await abandonDoc(); else { setThumbs([]); close(); }
    if (back) setLibrary(back);
  }, '옮기지 못했습니다.');

  /**
   * 보관함에서 고른 문서들을 고른 순서대로 새 문서 하나로 합치고 바로 연다.
   * keep: 원본 문서를 남긴다(쪽을 복제). 아니면 원본 문서 기록을 지우고 그 쪽들을 새 문서가 가져간다(되돌리기 가능).
   */
  const mergeDocs = (docs: Doc[], keep: boolean, view: string | null) => exclusive(async () => {
    await flushUndo();
    const base = nextOrder();
    const src = (await Promise.all(docs.map((d) => listPages(d)))).flat();
    lastOrder = base + src.length;
    const pages = src.map((p, i) => ({ ...p, id: keep ? crypto.randomUUID() : p.id, createdAt: base + i }));
    for (const p of pages) await addPage(p);
    const created = await withPdf({ id: crypto.randomUUID(), spaceId: docs[0].spaceId, name: `${docs[0].name} 외 ${docs.length - 1}개`, createdAt: Date.now() }, pages);
    await putDoc(created);
    if (!keep) for (const d of docs) await deleteDocRecord(d.id);
    setLibrary(null);
    const list = swapThumbs(pages);
    setOpenDoc(created);
    backTo.current = { view };
    dirty.current = false;
    hold({ items: [], ctx: created.id, moved: { created, restore: keep ? [] : docs, drop: keep }, label: keep ? `문서 ${docs.length}개를 합쳤어요` : `문서 ${docs.length}개를 합치고 원본을 지웠어요` });
    await open(0, list);
  }, '합치지 못했습니다.');

  /**
   * 지금 쪽 목록으로 PDF를 만들어 보관함에 넣는다. base가 있으면 그 문서를 고쳐 쓰고, 없으면 고른 공간에 새 문서를 만든다.
   * 새 문서의 쪽은 이때부터 그 문서에 속하므로, '찍는 중' 목록은 저절로 빈다.
   */
  async function writeDoc(base: Doc | null) {
    await flushUndo();
    const pages = await getPages(thumbsRef.current.map((t) => t.id));
    const now = Date.now();
    const doc = await withPdf(base
      ? { ...base, updatedAt: now }
      : { id: crypto.randomUUID(), spaceId: space.id, name: timestampName('pdf', spacePrefix(space)).replace(/\.pdf$/, ''), createdAt: now }, pages);
    // 저장 공간이 모자라 실패해도 공유·저장은 그대로 할 수 있다 (쪽은 지워지지 않는다).
    const kept = await putDoc(doc).then(() => true, () => false);
    if (kept && base) stale(null);
    navigator.storage?.persist?.().catch(() => {});
    return { doc, kept };
  }

  /** 다루던 문서에서 손을 떼고 '찍는 중인 새 문서'로 돌아간다 */
  async function leaveDoc() {
    setOpenDoc(null);
    backTo.current = null;
    dirty.current = false;
    await flushUndo();
    swapThumbs(await listPages());
  }

  const savePdf = () => exclusive(async () => {
    if (!thumbsRef.current.length) return;
    setMessage('PDF 만드는 중…');
    const r = await writeDoc(openDoc);
    setMessage(null);
    close();
    if (r.kept) await leaveDoc();
    setSaved(r);
  }, 'PDF를 만들지 못했습니다.');

  /** 연 문서를 닫는다: 쪽이 바뀌었으면 PDF를 다시 만들어 저장한다. 연 문서가 없으면 null */
  async function finishDoc() {
    if (!openDoc) return null;
    let doc = openDoc;
    if (dirty.current) {
      setMessage('바뀐 내용을 저장하는 중…');
      const r = await writeDoc(openDoc);
      if (!r.kept) throw new Error('저장 공간 부족');
      doc = r.doc;
      setMessage(`‘${doc.name}’ 저장했어요`);
    }
    close();
    await leaveDoc();
    return doc;
  }
  const SAVE_FAIL = '바뀐 내용을 저장하지 못했습니다. 저장 공간을 확인해 주세요.';

  /** 보관함의 문서를 열어 쪽을 고친다. back이 있으면 검토 화면으로 열고, 닫을 때 그 보관함 화면으로 돌아간다. */
  const openDocument = (doc: Doc, back: LibView | null) => exclusive(async () => {
    await flushUndo();
    const pages = await listPages(doc);
    if (!pages.length) { setMessage('이 문서의 쪽을 찾지 못했어요.'); return; }
    const list = swapThumbs(pages);
    setLibrary(null);
    setSaved(null);
    setOpenDoc(doc);
    backTo.current = back;
    dirty.current = pages.length !== doc.pageIds?.length;
    if (back) await open(0, list);
    else setMessage(`‘${doc.name}’에 이어서 찍어요`);
  }, '문서를 열지 못했습니다.');

  /** 검토 화면 닫기: 보관함에서 연 문서면 저장하고 보관함으로, 아니면 카메라로 */
  function leaveReview() {
    const back = backTo.current;
    if (!openDoc || !back) return close();
    exclusive(async () => { await finishDoc(); setLibrary(back); }, SAVE_FAIL);
  }

  const openLibrary = () => exclusive(async () => {
    const doc = await finishDoc();
    setLibrary({ view: doc ? doc.spaceId : null });
  }, SAVE_FAIL);

  async function openPicker() {
    const n: Record<string, number> = {};
    for (const d of await listDocs().catch(() => [])) n[d.spaceId] = (n[d.spaceId] ?? 0) + 1;
    setPicker(n);
  }

  /** 찍을 공간을 바꾼다. 공간에 정해 둔 촬영 모드가 있으면 같이 바꾼다. */
  function pickSpace(s: Space) {
    setSpaceId(s.id);
    if (s.book !== undefined) setBook(s.book);
    setPicker(null);
    setMessage(`이제 ‘${s.name}’에 저장해요${s.book === undefined ? '' : s.book ? ' · 책 모드' : ' · 문서 모드'}`);
  }

  function renameSaved(name: string) {
    if (!saved) return;
    const doc = { ...saved.doc, name };
    setSaved({ ...saved, doc });
    if (saved.kept) putDoc(doc).catch(() => setMessage('보관함 이름을 바꾸지 못했습니다.'));
  }

  /** 카메라 화면을 옆으로 밀어 문서 ↔ 책 */
  function onSwipeEnd(e: React.PointerEvent) {
    const s = swipe.current;
    swipe.current = null;
    if (!s) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 50) setBook(dx < 0);
  }

  /** 검토 화면을 옆으로 밀어 앞뒤 페이지 */
  function onPagerEnd(e: React.PointerEvent) {
    const s = swipe.current;
    swipe.current = null;
    if (!s || !viewing) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (Math.abs(dx) < 50 || Math.abs(dy) > 60) return;
    const j = viewing.index + (dx < 0 ? 1 : -1);
    if (j >= 0 && j < thumbs.length) open(j);
  }

  // 안내 한 줄: 자동 촬영 상태, 그 위에 빛 반사·비스듬함(엔진의 hint)
  const hint = !ready || overlay ? null
    : auto ? { cls: 'auto-hint', text: busy ? '처리 중…' : liveHint && autoState !== 'waiting' ? liveHint : AUTO_HINT[autoState] }
      : liveHint ? { cls: 'tilt-hint', text: liveHint } : null;
  const status = detectText(detect);
  // 인식 상태 글자는 준비 중이거나 AI 대신 OpenCV로 돌 때만 보인다. 평소엔 점 하나
  const statusShown = detect.kind === 'loading' || (detect.kind === 'running' && detect.engine !== 'ai' && !!detect.aiNote);
  const top = thumbs.slice(-3);

  return (
    <div className="app">
      <div className="top-inset" aria-hidden="true" />
      <header className="app-header camera-header">
        <h1 className="sr-only">Open Scanner</h1>
        <button className="space-chip" onClick={openPicker} disabled={busy || !!openDoc} aria-label={`작업 공간: ${space.name}. 눌러서 바꾸기`}>
          <i className="dot" style={{ background: space.color }} /><span>{space.name}</span><Icon name="down" size={16} />
        </button>
        <div className="toggles">
          {torch !== null && (
            <button className="toggle" aria-pressed={torch} onClick={() => setTorch(!torch)}>
              <Icon name="flash" />플래시
            </button>
          )}
          <button className="toggle" aria-pressed={multi} onClick={() => setMulti(!multi)} title="셔터 순간 여러 장을 겹쳐 어두운 곳의 노이즈를 줄입니다">
            <Icon name="layers" />겹쳐 찍기
          </button>
          <button className="toggle" aria-pressed={auto} onClick={() => setAuto(!auto)} title="문서가 잠깐 멈추면 저절로 찍습니다">
            <Icon name="auto" />자동
          </button>
          <button className="toggle" onClick={() => setSettings(true)}>
            <Icon name="settings" />설정
          </button>
        </div>
      </header>

      {openDoc && (
        <div className="doc-bar" role="status">
          <Icon name="doc" size={20} />
          <span><b>{openDoc.name}</b>에 쪽 추가 중</span>
          <button onClick={() => exclusive(async () => { await finishDoc(); }, SAVE_FAIL)} disabled={busy}>완료</button>
        </div>
      )}

      <main
        className="viewer"
        ref={viewerRef}
        onPointerDown={(e) => { swipe.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={onSwipeEnd}
        onPointerCancel={() => { swipe.current = null; }}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          onLoadedData={onLoaded}
          onResize={onLoaded}
          aria-label="카메라 화면"
        />
        {size && liveQuad && (
          <svg className="live-quad" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
            <polygon className={`quad ${autoState}`} points={liveQuad.map((p) => `${p.x},${p.y}`).join(' ')} />
            {book && (() => { const [a, b] = midSplit(liveQuad); return <line className="split" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />; })()}
          </svg>
        )}
        {shots > 0 && <div key={shots} className="shutter-flash" aria-hidden="true" />}
        {hint?.text && <p className={`hint ${hint.cls}`} role="status">{hint.text}</p>}
        {error && (
          <div className="notice">
            <p>{error}<br />아래 &lsquo;사진&rsquo;으로 앨범의 사진을 불러올 수 있어요.</p>
            <button onClick={retryCamera}>카메라 다시 켜기</button>
          </div>
        )}
        {!error && !ready && <p className="notice">카메라를 켜는 중…</p>}
        {ready && !overlay && (
          detect.kind === 'error'
            ? <button className="detect-status error" onClick={retryDetect} title="눌러서 다시 시도">인식 실패: {detect.reason}</button>
            : <span className={`detect-status ${detect.kind}`} title={status}>
                <i aria-hidden="true" /><span className={statusShown ? '' : 'sr-only'}>{status}</span>
              </span>
        )}
        <span className="app-version">v{__APP_VERSION__}</span>
      </main>

      <footer className="dock">
        <div className="modes" role="group" aria-label="촬영 모드">
          <button aria-pressed={!book} onClick={() => setBook(false)}>문서</button>
          <button aria-pressed={book} onClick={() => setBook(true)}>책</button>
        </div>
        <div className="dock-row">
          <div className="dock-side">
            <button className="dock-btn" onClick={() => fileRef.current?.click()} disabled={busy}>
              <Icon name="photo" />사진
            </button>
            <button className="dock-btn" onClick={openLibrary} disabled={busy}>
              <Icon name="library" />보관함
            </button>
          </div>
          <button className="shutter" onClick={shoot} disabled={!ready || busy} aria-label="촬영" />
          <div className="dock-side end">
            <button
              ref={stackRef}
              className="stack"
              data-count={thumbs.length}
              onClick={() => thumbs.length && open(thumbs.length - 1)}
              disabled={!thumbs.length}
              aria-label={thumbs.length ? `찍은 ${thumbs.length}쪽 검토` : '찍은 페이지 없음'}
            >
              {top.map((t, i) => <img key={t.id} src={t.url} alt="" style={{ ['--i' as string]: top.length - 1 - i }} />)}
              {thumbs.length > 0 && <b className="stack-count" key={thumbs.length}>{thumbs.length}</b>}
            </button>
            <button className="save" onClick={savePdf} disabled={!thumbs.length || busy}>PDF 저장</button>
          </div>
        </div>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => chooseFiles(e.target.files)} />
      </footer>

      {viewing && (
        <div className="page-view" role="dialog" aria-label={`${viewing.index + 1}쪽`}>
          <header className="app-header">
            <button className="text-btn" onClick={leaveReview} disabled={busy && !!openDoc}>닫기</button>
            <span className="header-title">{viewing.index + 1} / {thumbs.length}{openDoc && <small className="sub">{openDoc.name}</small>}</span>
            <button className="text-btn primary" onClick={savePdf} disabled={busy}>PDF 저장</button>
          </header>
          <div
            className="pager"
            onPointerDown={(e) => { swipe.current = { x: e.clientX, y: e.clientY }; }}
            onPointerUp={onPagerEnd}
            onPointerCancel={() => { swipe.current = null; }}
          >
            <button className="pager-arrow prev" onClick={() => open(viewing.index - 1)} disabled={viewing.index === 0} aria-label="이전 쪽"><Icon name="left" /></button>
            <img key={viewing.id} className="page-img" src={viewing.url} alt={`${viewing.index + 1}쪽`} draggable={false} />
            <button className="pager-arrow next" onClick={() => open(viewing.index + 1)} disabled={viewing.index === thumbs.length - 1} aria-label="다음 쪽"><Icon name="right" /></button>
            {busy && <p className="busy">처리 중…</p>}
          </div>
          {viewing.note && <p className="page-note" role="status">휜 페이지 펴기 실패: {viewing.note}. 원근 보정만 했어요.</p>}
          {tool === 'filter' ? (
            <div className="chips tool-panel" role="radiogroup" aria-label="필터">
              {FILTERS.map((f) => (
                <button key={f.id} role="radio" aria-checked={viewing.filter === f.id} onClick={() => refilter(f.id)} disabled={busy}>{f.label}</button>
              ))}
            </div>
          ) : (
            <div
              className={drag ? 'review-strip sorting' : 'review-strip'}
              ref={reviewStripRef}
              aria-label="찍은 페이지"
              onPointerMove={dragMove}
              onPointerUp={dragEnd}
              onPointerCancel={dragStop}
            >
              {thumbs.map((t, i) => (
                <button
                  key={t.id}
                  className={drag?.from === i ? 'thumb dragging' : 'thumb'}
                  style={{ transform: dragShift(i) }}
                  aria-current={i === viewing.index}
                  onClick={() => { if (!dragged.current) open(i); }}
                  onPointerDown={(e) => dragStart(e, i)}
                  onContextMenu={(e) => e.preventDefault()}
                  aria-label={`${i + 1}쪽 보기`}
                  title="길게 눌러 끌면 순서를 바꿉니다"
                >
                  <img src={t.url} alt="" draggable={false} />
                  <span>{i + 1}</span>
                  {t.warn && <span className="warn" title="휜 페이지 펴기 실패">!</span>}
                </button>
              ))}
              <button className="thumb add" onClick={() => { backTo.current = null; close(); }} aria-label="쪽 추가" title="카메라로 돌아가 이어서 찍기"><Icon name="plus" /></button>
              <button className="strip-btn plain" onClick={() => setPicking(new Set())} disabled={busy}><Icon name="select" size={18} />선택</button>
              {!openDoc && <button className="strip-btn" onClick={() => setDiscarding(true)} disabled={busy}>모두 버리기</button>}
            </div>
          )}
          <footer className="toolbar">
            <button className="tool" onClick={reedit} disabled={busy}><Icon name="crop" />자르기</button>
            <button className="tool" onClick={rotate} disabled={busy}><Icon name="rotate" />회전</button>
            <button className="tool" aria-pressed={tool === 'filter'} onClick={() => (viewing.original ? setTool(tool ? null : 'filter') : setMessage('촬영 원본이 없는 쪽이라 필터를 바꿀 수 없어요'))} disabled={busy}><Icon name="filter" />필터</button>
            <div className="tool order" role="group" aria-label="순서">
              <span>
                <button onClick={() => move(-1)} disabled={viewing.index === 0 || busy} aria-label="앞으로 옮기기"><Icon name="left" size={20} /></button>
                <button onClick={() => move(1)} disabled={viewing.index === thumbs.length - 1 || busy} aria-label="뒤로 옮기기"><Icon name="right" size={20} /></button>
              </span>
              순서
            </div>
            <button className="tool danger" onClick={remove} disabled={busy}><Icon name="trash" />삭제</button>
          </footer>
        </div>
      )}

      {viewing && picking && (
        <div className="pick-view" role="dialog" aria-label="사진 고르기">
          <header className="app-header">
            <button className="text-btn" onClick={() => setPicking(null)}>취소</button>
            <span className="header-title">{picking.size ? `${picking.size}장 고름` : '사진 고르기'}</span>
            <button className="text-btn primary" onClick={() => setPicking(picking.size === thumbs.length ? new Set() : new Set(thumbs.map((t) => t.id)))}>
              {picking.size === thumbs.length ? '전체 해제' : '전체 선택'}
            </button>
          </header>
          <ul className="pick-grid" aria-label="문서의 사진">
            {thumbs.map((t, i) => {
              const on = picking.has(t.id);
              return (
                <li key={t.id}>
                  <button aria-pressed={on} aria-label={`${i + 1}쪽`} onClick={() => setPicking((s) => { const n = new Set(s); if (!n.delete(t.id)) n.add(t.id); return n; })}>
                    <img src={t.url} alt="" draggable={false} />
                    <span className="pick-no">{i + 1}</span>
                    <span className="pick-mark" aria-hidden="true">{on && <Icon name="check" size={18} />}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <footer className="library-tools select three">
            <button className="export-btn" disabled={!picking.size || busy} onClick={async () => { const n: Record<string, number> = {}; for (const d of await listDocs().catch(() => [])) n[d.spaceId] = (n[d.spaceId] ?? 0) + 1; setPickCounts(n); setPickSheet('move'); }} aria-label={`고른 ${picking.size}장 옮기기`}><Icon name="move" />옮기기</button>
            <button className="export-btn" disabled={!picking.size || busy} onClick={() => setPickSheet('export')} aria-label={`고른 ${picking.size}장 내보내기`}><Icon name="share" />내보내기</button>
            <button className="export-btn danger" disabled={!picking.size || busy} onClick={removePicked} aria-label={`고른 ${picking.size}장 삭제`}><Icon name="trash" />삭제</button>
          </footer>
        </div>
      )}
      {picking && pickSheet === 'move' && (
        <SpacePicker
          title={`고른 ${picking.size}장을 어디로 옮길까요?`}
          note="고른 사진이 그 공간의 새 문서가 되고 지금 문서에서는 빠져요. 지금 공간을 고르면 새 문서로 떼어내요."
          spaces={spaces}
          counts={pickCounts}
          current={space.id}
          onPick={movePicked}
          onNew={() => setPickSheet('newSpace')}
          onClose={() => setPickSheet(null)}
        />
      )}
      {picking && pickSheet === 'newSpace' && (
        <SpaceEditor
          space={null}
          taken={spaces.map((s) => s.name)}
          onSave={async (s) => { await putSpace(s); await reloadSpaces(); movePicked(s); }}
          onClose={() => setPickSheet('move')}
        />
      )}
      {picking && pickSheet === 'export' && (
        <ExportSheet
          docs={[pickedDoc()]}
          title={`고른 ${picking.size}장 내보내기`}
          spaceQuality={isQuality(space.quality) ? space.quality : undefined}
          onPc={(f) => { setPickSheet(null); setPcFiles(f); }}
          onClose={() => setPickSheet(null)}
        />
      )}
      {pcFiles && <SendToPc files={pcFiles} stream={stream} onClose={() => setPcFiles(null)} />}

      {settings && <Settings filter={defaultFilter} onFilter={setDefaultFilter} stream={stream} onClose={() => setSettings(false)} />}

      {discarding && (
        <Sheet label="모두 버리기" onClose={() => setDiscarding(false)}>
          <h2>찍은 {thumbs.length}쪽을 모두 버릴까요?</h2>
          <p>아직 저장하지 않은 새 문서의 쪽이에요. 보관함에 저장한 문서는 그대로 남아요. 버린 직후 잠깐은 되돌릴 수 있어요.</p>
          <button className="sheet-btn danger center" onClick={discardAll}>{thumbs.length}쪽 버리기</button>
          <button className="sheet-btn plain" onClick={() => setDiscarding(false)}>취소</button>
        </Sheet>
      )}

      {importing && (
        <Sheet label="여러 장 불러오기" onClose={() => setImporting(null)}>
          <h2>사진 {importing.length}장</h2>
          <button className="sheet-btn primary" onClick={() => importOneByOne(importing)}>
            한 장씩 모서리 확인<small>장마다 모서리를 보고 맞춥니다</small>
          </button>
          <button className="sheet-btn" onClick={() => importAuto(importing)}>
            자동으로 보정<small>바로 추가해요. 어긋난 장은 찍은 페이지 목록에서 골라 &lsquo;자르기&rsquo;로 고칠 수 있어요</small>
          </button>
          <button className="sheet-btn plain" onClick={() => setImporting(null)}>취소</button>
        </Sheet>
      )}

      {saved && (
        <DocSheet
          key={saved.doc.id}
          title="PDF 준비됨"
          doc={saved.doc}
          note={saved.kept
            ? <>&lsquo;{(spaces.find((s) => s.id === saved.doc.spaceId) ?? spaces[0]).name}&rsquo; 공간에 저장했어요</>
            : '저장 공간이 모자라 보관함에 남기지 못했어요. 공유나 기기에 저장으로 보관해 주세요.'}
          stream={stream}
          spaceQuality={((q) => (isQuality(q) ? q : undefined))(spaces.find((s) => s.id === saved.doc.spaceId)?.quality)}
          onRename={renameSaved}
          onClose={() => setSaved(null)}
        >
          {saved.kept && (
            <button className="sheet-btn" onClick={() => openDocument(saved.doc, null)} disabled={busy}>
              이 문서에 쪽 더 찍기<small>닫으면 새 문서를 찍기 시작해요</small>
            </button>
          )}
        </DocSheet>
      )}

      {picker && !newSpace && (
        <SpacePicker
          title="어느 작업 공간에 저장할까요?"
          spaces={spaces}
          counts={picker}
          current={space.id}
          onPick={pickSpace}
          onNew={() => setNewSpace(true)}
          onClose={() => setPicker(null)}
        />
      )}
      {newSpace && (
        <SpaceEditor
          space={null}
          taken={spaces.map((s) => s.name)}
          onSave={async (s) => { await putSpace(s); await reloadSpaces(); setNewSpace(false); pickSpace(s); }}
          onClose={() => setNewSpace(false)}
        />
      )}

      {library && (
        <Library
          key={libKey}
          spaces={spaces}
          current={chosen.id}
          view={library.view}
          stream={stream}
          onClose={() => setLibrary(null)}
          onSpaces={reloadSpaces}
          onOpen={(doc, view) => openDocument(doc, { view })}
          onShoot={(s) => { pickSpace(s); setLibrary(null); }}
          onMerge={mergeDocs}
        />
      )}

      {editing && (
        <Editor
          key={editing.original.size + ':' + (editing.id ?? '')}
          image={{ blob: editing.original, width: editing.width, height: editing.height }}
          quad={editing.quad}
          filter={editing.filter}
          split={editing.split}
          dewarp={editing.dewarp}
          warn={editing.warn}
          missed={editing.missed}
          cancelLabel={editing.id ? '취소' : editing.fromFile ? (queue.length ? '건너뛰기' : '취소') : '다시 찍기'}
          onCancel={() => nextEdit(editing)}
          onConfirm={confirmEdit}
        />
      )}

      {message
        ? <p className="toast fixed" role="status">{message}</p>
        : undo && <p className="toast fixed" role="status">{undo.label}<button onClick={undoRemove}>되돌리기</button></p>}

      {onboarding && <Onboarding onDone={finishOnboarding} />}
      {!onboarding && changes.length > 0 && <ChangesSheet changes={changes} onClose={() => { markChangesSeen(); setChanges([]); }} />}
      {/* 새 버전 알림: 찍거나 고치는 중(모서리 맞추기·검토·연 문서·찍던 쪽이 있는 촬영 화면)에는 띄우지 않고, 보관함·설정 같은 쉬는 화면에서 띄운다 */}
      {updateWaiting && !updateClosed && !busy && !editing && !viewing && !openDoc && !importing && !onboarding && (library || settings || !thumbs.length) && (
        <div className="update-bar" role="alert">
          <span>새 버전이 있어요</span>
          <button className="update-go" onClick={() => applyUpdate()}>업데이트</button>
          <button className="update-x" onClick={() => setUpdateClosed(true)} aria-label="새 버전 알림 닫기">닫기</button>
        </div>
      )}
    </div>
  );
}
