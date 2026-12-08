import { useEffect, useRef, useState } from 'react';
import { grabFrames } from './camera/grab';
import { useCamera } from './camera/useCamera';
import { Editor } from './components/Editor';
import { Icon } from './components/icons';
import { Library } from './components/Library';
import { Onboarding, useOnboarding } from './components/Onboarding';
import { SendToPc } from './components/SendToPc';
import { scan } from './scan/client';
import { defaultQuad, splitQuad, type Point, type Quad, type Split } from './scan/detect';
import { FILTERS, isFilter, type Filter } from './scan/enhance';
import { useAutoCapture, type AutoState } from './scan/useAutoCapture';
import type { Warn } from './scan/quality';
import { detectText, useLiveQuad } from './scan/useLiveQuad';
import { makePdf } from './pdf';
import { addPage, clearPages, deletePage, getPage, listPages, putDoc, type Doc, type Page } from './store';
import { rotateJpeg } from './utils/image';
import { canShareFile, downloadFile, shareFile, timestampName } from './utils/share';

const STACK_FRAMES = 4; // 겹쳐 찍기 장수. ponytail: iPhone에서 느리거나 메모리가 부족하면 3으로

type Thumb = { id: string; url: string; warn?: boolean };
/** 모서리 맞추기 중인 사진. id가 있으면 이미 저장된 페이지를 다시 보정하는 중. */
type Editing = {
  original: Blob; width: number; height: number; quad: Quad; filter: Filter;
  id?: string; createdAt?: number; fromFile?: boolean; rotate?: number;
  warn?: Warn | null; // 셔터 사진이 흔들렸거나 빛 반사가 있음 → 모서리 맞추기 화면 위에 배너
  split?: Split | null; // 책: 두 쪽 나누는 선
  dewarp?: boolean; // 책: 휜 페이지 펴기 (undefined면 스위치 숨김)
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

/** 브라우저에 남겨 두는 켜기/끄기 설정. 저장이 막혀 있어도 동작한다. */
function useSetting(key: string, initial: boolean) {
  const [v, setV] = useState(() => {
    try { const s = localStorage.getItem(key); return s === null ? initial : s === '1'; } catch { return initial; }
  });
  const set = (x: boolean) => {
    try { localStorage.setItem(key, x ? '1' : '0'); } catch { /* 저장 불가: 이번 실행에만 적용 */ }
    setV(x);
  };
  return [v, set] as const;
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

/** 파일 이름으로 못 쓰는 글자를 뺀다 */
const cleanName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.pdf$/i, '');

export default function App() {
  const { videoRef, ready, error, size, onLoaded, torch, setTorch } = useCamera();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [queue, setQueue] = useState<File[]>([]); // 한 장씩 확인할 남은 사진
  const [importing, setImporting] = useState<File[] | null>(null); // 여러 장 불러오기 방법 고르는 중
  const [viewing, setViewing] = useState<{ id: string; url: string; index: number; note?: string } | null>(null);
  const [tool, setTool] = useState<'filter' | null>(null); // 검토 화면에서 펼친 도구
  const [pdf, setPdf] = useState<{ blob: Blob; name: string; pages: number; doc: Doc | null } | null>(null);
  const [pdfName, setPdfName] = useState('');
  const [library, setLibrary] = useState(false);
  const [sendPc, setSendPc] = useState(false);
  const [auto, setAuto] = useSetting('os-auto', false);
  const [multi, setMulti] = useSetting('os-multi', false);
  const [book, setBook] = useSetting('os-book', false);
  const [defaultFilter, setDefaultFilter] = useDefaultFilter();
  const [settings, setSettings] = useState(false);
  const [onboarding, finishOnboarding] = useOnboarding();
  const overlay = !!(editing || viewing || importing || pdf || library || onboarding || settings);
  const { quad: liveQuad, motion, status: detect, retry: retryDetect, hint: liveHint } = useLiveQuad(videoRef, ready && !overlay, book);
  const [thumbs, setThumbs] = useState<Thumb[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState<string | null>(null);
  const [shots, setShots] = useState(0); // 셔터 번쩍임 다시 그리기용
  const fileRef = useRef<HTMLInputElement>(null);
  const stackRef = useRef<HTMLButtonElement>(null);
  const viewerRef = useRef<HTMLElement>(null);
  const reviewStripRef = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    listPages()
      .then((ps) => setThumbs(ps.map((p) => ({ id: p.id, url: URL.createObjectURL(p.thumb), warn: !!p.dewarpFail }))))
      .catch(() => setMessage('저장된 페이지를 불러오지 못했습니다.'));
  }, []);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 2500);
    return () => clearTimeout(t);
  }, [message]);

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

  function showThumb(p: Page) {
    const t: Thumb = { id: p.id, url: URL.createObjectURL(p.thumb), warn: !!p.dewarpFail };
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

  const shoot = () => exclusive(async () => {
    if (!ready) return;
    const r = await capture();
    // 흔들림·빛 반사는 모서리 맞추기 화면 위 배너로 알리고, 다시 찍을지는 사용자가 고른다
    setEditing({ ...editingFor(r, r.original, false), warn: r.warn });
  }, '촬영하지 못했습니다.');

  /** 찾은 결과로 모서리 맞추기 상태를 만든다. 책 모드면 나누는 선과 펴기를 켠다. */
  function editingFor(r: { width: number; height: number; quad: Quad | null; split: Split | null }, original: Blob, fromFile: boolean): Editing {
    const quad = r.quad ?? defaultQuad(r.width, r.height, fromFile ? 0 : 0.08);
    return {
      original, width: r.width, height: r.height, quad, filter: defaultFilter, fromFile,
      ...(book ? { split: r.split ?? midSplit(quad), dewarp: true } : {}),
    };
  }

  /** 확인 없이 저장 (자동 촬영, 여러 장 자동 보정). 책이면 두 쪽으로 나눠 편다. */
  async function saveAuto(original: Blob, quad: Quad, split: Split | null) {
    const quads = book ? splitQuad(quad, split ?? midSplit(quad)) : [quad];
    for (const q of quads) showThumb(await processAndSave({ original }, q, defaultFilter, book || undefined));
  }

  // 자동 촬영은 모서리 확인 없이 바로 보정해 추가한다. 어긋나면 검토 화면에서 고친다.
  // 흔들렸으면 저장하지 않고 false: 다시 멈추면 찍는다.
  const autoShoot = async () => {
    let ok = true;
    await exclusive(async () => {
      if (!ready || overlay) return;
      const r = await capture();
      if (!r.quad) { setMessage('문서를 놓쳤어요. 다시 비춰 주세요.'); return; }
      if (r.warn === 'blur') { ok = false; setMessage('흔들렸어요 · 다시 찍을게요'); return; }
      await saveAuto(r.original, r.quad, r.split);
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
      return { ...v, url: URL.createObjectURL(page.image), note: page.dewarpFail };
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

  async function open(index: number) {
    const page = await getPage(thumbs[index].id);
    if (!page) return;
    setViewing((v) => {
      if (v) URL.revokeObjectURL(v.url);
      return { id: page.id, index, url: URL.createObjectURL(page.image), note: page.dewarpFail };
    });
    requestAnimationFrame(() => reviewStripRef.current?.children[index]?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }));
  }

  function close() {
    if (viewing) URL.revokeObjectURL(viewing.url);
    setViewing(null);
    setTool(null);
  }

  async function reedit() {
    if (!viewing) return;
    setTool(null);
    const page = await getPage(viewing.id);
    if (!page) return;
    const original = page.original ?? page.image;
    // M1에서 찍은 페이지는 원본이 따로 없다: 결과 이미지 전체를 원본으로 쓴다.
    const { width: w, height: h } = page.original ? await scan.find(original) : page;
    setEditing({
      original, width: w, height: h, id: page.id, createdAt: page.createdAt, rotate: page.original ? page.rotate : 0,
      quad: page.quad ?? defaultQuad(w, h, 0), filter: page.filter ?? 'original',
      dewarp: page.dewarp ?? (book ? false : undefined),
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

  async function move(dir: -1 | 1) {
    if (!viewing) return;
    const i = viewing.index, j = i + dir;
    if (j < 0 || j >= thumbs.length) return;
    const [a, b] = await Promise.all([getPage(thumbs[i].id), getPage(thumbs[j].id)]);
    if (!a || !b) return;
    [a.createdAt, b.createdAt] = [b.createdAt, a.createdAt];
    await addPage(a);
    await addPage(b);
    setThumbs((ts) => { const n = [...ts]; [n[i], n[j]] = [n[j], n[i]]; return n; });
    setViewing({ ...viewing, index: j });
  }

  async function remove() {
    if (!viewing) return;
    const { id, index } = viewing;
    await deletePage(id);
    const rest = thumbs.filter((t) => {
      if (t.id === id) URL.revokeObjectURL(t.url);
      return t.id !== id;
    });
    setThumbs(rest);
    if (!rest.length) return close();
    const k = Math.min(index, rest.length - 1);
    const page = await getPage(rest[k].id);
    if (!page) return close();
    URL.revokeObjectURL(viewing.url);
    setViewing({ id: page.id, index: k, url: URL.createObjectURL(page.image), note: page.dewarpFail });
  }

  const savePdf = () => exclusive(async () => {
    setMessage('PDF 만드는 중…');
    const pages = await listPages();
    const blob = await makePdf(pages);
    const name = timestampName('pdf').replace(/\.pdf$/, '');
    const doc: Doc = { id: crypto.randomUUID(), name, createdAt: Date.now(), pages: pages.length, size: blob.size, blob, thumb: pages[0]?.thumb };
    // 보관함에 남긴다. 저장 공간이 모자라 실패해도 공유·저장은 그대로 할 수 있다.
    const kept = await putDoc(doc).then(() => true, () => false);
    navigator.storage?.persist?.().catch(() => {});
    setMessage(null);
    close();
    setPdfName(name);
    setPdf({ blob, name, pages: pages.length, doc: kept ? doc : null });
  }, 'PDF를 만들지 못했습니다.');

  /** 이름 칸을 떠나면 확정: 보관함 이름도 같이 바꾼다 */
  async function commitName() {
    if (!pdf) return;
    const name = cleanName(pdfName) || pdf.name;
    setPdfName(name);
    if (name === pdf.name) return;
    setPdf({ ...pdf, name, doc: pdf.doc && { ...pdf.doc, name } });
    if (pdf.doc) await putDoc({ ...pdf.doc, name }).catch(() => setMessage('보관함 이름을 바꾸지 못했습니다.'));
  }
  const pdfFile = pdf && new File([pdf.blob], `${cleanName(pdfName) || pdf.name}.pdf`, { type: 'application/pdf' });

  async function share() {
    if (!pdfFile) return;
    const r = await shareFile(pdfFile);
    if (r === 'failed') setMessage('공유하지 못했습니다. 기기에 저장을 눌러 주세요.');
  }

  async function startOver() {
    if (!confirm(`찍은 ${thumbs.length}쪽을 모두 지울까요? 보관함의 PDF는 남습니다.`)) return;
    await clearPages();
    thumbs.forEach((t) => URL.revokeObjectURL(t.url));
    setThumbs([]);
    setPdf(null);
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
        <span className="logo">Open Scanner</span>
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
        {error && <p className="notice">{error}<br />아래 &lsquo;사진&rsquo;으로 앨범의 사진을 불러올 수 있어요.</p>}
        {!error && !ready && <p className="notice">카메라를 켜는 중…</p>}
        {message && <p className="toast" role="status">{message}</p>}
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
            <button className="dock-btn" onClick={() => setLibrary(true)} disabled={busy}>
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
            <button className="text-btn" onClick={close}>닫기</button>
            <span className="header-title">{viewing.index + 1} / {thumbs.length}</span>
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
                <button key={f.id} role="radio" aria-checked={false} onClick={() => refilter(f.id)} disabled={busy}>{f.label}</button>
              ))}
            </div>
          ) : (
            <div className="review-strip" ref={reviewStripRef} aria-label="찍은 페이지">
              {thumbs.map((t, i) => (
                <button key={t.id} className="thumb" aria-current={i === viewing.index} onClick={() => open(i)} aria-label={`${i + 1}쪽 보기`}>
                  <img src={t.url} alt="" />
                  <span>{i + 1}</span>
                  {t.warn && <span className="warn" title="휜 페이지 펴기 실패">!</span>}
                </button>
              ))}
            </div>
          )}
          <footer className="toolbar">
            <button className="tool" onClick={reedit} disabled={busy}><Icon name="crop" />자르기</button>
            <button className="tool" onClick={rotate} disabled={busy}><Icon name="rotate" />회전</button>
            <button className="tool" aria-pressed={tool === 'filter'} onClick={() => setTool(tool ? null : 'filter')} disabled={busy}><Icon name="filter" />필터</button>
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

      {settings && (
        <div className="sheet-back" role="dialog" aria-label="설정" onClick={(e) => { if (e.target === e.currentTarget) setSettings(false); }}>
          <div className="sheet">
            <h2>설정</h2>
            <p className="sheet-note">기본 필터 · 새로 찍은 페이지에 먼저 적용돼요</p>
            <div className="chips" role="radiogroup" aria-label="기본 필터">
              {FILTERS.map((f) => (
                <button key={f.id} role="radio" aria-checked={defaultFilter === f.id} onClick={() => setDefaultFilter(f.id)}>{f.label}</button>
              ))}
            </div>
            <button className="sheet-btn plain" onClick={() => setSettings(false)}>닫기</button>
          </div>
        </div>
      )}

      {importing && (
        <div className="sheet-back" role="dialog" aria-label="여러 장 불러오기">
          <div className="sheet">
            <h2>사진 {importing.length}장</h2>
            <button className="sheet-btn primary" onClick={() => importOneByOne(importing)}>
              한 장씩 모서리 확인<small>장마다 모서리를 보고 맞춥니다</small>
            </button>
            <button className="sheet-btn" onClick={() => importAuto(importing)}>
              자동으로 보정<small>바로 추가해요. 어긋난 장은 찍은 페이지 목록에서 골라 &lsquo;자르기&rsquo;로 고칠 수 있어요</small>
            </button>
            <button className="sheet-btn plain" onClick={() => setImporting(null)}>취소</button>
          </div>
        </div>
      )}

      {pdf && pdfFile && sendPc && (
        <SendToPc files={[pdfFile]} withPages stream={(videoRef.current?.srcObject as MediaStream | null) ?? null} onClose={() => setSendPc(false)} />
      )}

      {pdf && pdfFile && !sendPc && (
        <div className="sheet-back" role="dialog" aria-label="PDF 준비됨">
          <div className="sheet export">
            <h2>PDF 준비됨</h2>
            <label className="name-field">
              <span className="sr-only">PDF 이름</span>
              <input
                value={pdfName}
                onChange={(e) => setPdfName(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                enterKeyHint="done"
                aria-label="PDF 이름"
              />
              <span className="ext" aria-hidden="true">.pdf</span>
            </label>
            <p>{pdf.pages}쪽 · {(pdf.blob.size / 1e6).toFixed(1)}MB · {pdf.doc ? '보관함에 저장했습니다' : '저장 공간이 모자라 보관함에 남기지 못했어요. 공유나 기기에 저장으로 보관해 주세요.'}</p>
            <div className="export-actions">
              {canShareFile(pdfFile) && <button className="export-btn" onClick={share}><Icon name="share" />공유</button>}
              <button className="export-btn" onClick={() => downloadFile(pdfFile)}><Icon name="download" />기기에 저장</button>
              <button className="export-btn" onClick={() => setSendPc(true)}><Icon name="pc" />PC로 보내기</button>
            </div>
            <button className="sheet-btn danger" onClick={startOver}>모두 지우고 새로 시작<small>찍은 페이지만 지워요. 만든 PDF는 그대로 남아요</small></button>
            <button className="sheet-btn plain" onClick={() => { commitName(); setPdf(null); }}>닫기</button>
          </div>
        </div>
      )}

      {library && <Library stream={(videoRef.current?.srcObject as MediaStream | null) ?? null} onClose={() => setLibrary(false)} />}

      {editing && (
        <Editor
          key={editing.original.size + ':' + (editing.id ?? '')}
          image={{ blob: editing.original, width: editing.width, height: editing.height }}
          quad={editing.quad}
          filter={editing.filter}
          split={editing.split}
          dewarp={editing.dewarp}
          warn={editing.warn}
          cancelLabel={editing.id ? '취소' : editing.fromFile ? (queue.length ? '건너뛰기' : '취소') : '다시 찍기'}
          onCancel={() => nextEdit(editing)}
          onConfirm={confirmEdit}
        />
      )}

      {onboarding && <Onboarding onDone={finishOnboarding} />}
    </div>
  );
}
