import { useEffect, useRef, useState } from 'react';
import { grabFrames } from './camera/grab';
import { useCamera } from './camera/useCamera';
import { Editor } from './components/Editor';
import { Library } from './components/Library';
import { SendToPc } from './components/SendToPc';
import { scan } from './scan/client';
import { defaultQuad, splitQuad, type Point, type Quad, type Split } from './scan/detect';
import type { Filter } from './scan/enhance';
import { useAutoCapture, type AutoState } from './scan/useAutoCapture';
import { WARN_TEXT } from './scan/quality';
import { detectText, useLiveQuad } from './scan/useLiveQuad';
import { makePdf } from './pdf';
import { addPage, clearPages, deletePage, getPage, listPages, putDoc, type Page } from './store';
import { canShareFile, downloadFile, shareFile, timestampName } from './utils/share';

const STACK_FRAMES = 4; // 겹쳐 찍기 장수. ponytail: iPhone에서 느리거나 메모리가 부족하면 3으로

type Thumb = { id: string; url: string; warn?: boolean };
/** 모서리 맞추기 중인 사진. id가 있으면 이미 저장된 페이지를 다시 보정하는 중. */
type Editing = {
  original: Blob; width: number; height: number; quad: Quad; filter: Filter;
  id?: string; createdAt?: number; fromFile?: boolean;
  split?: Split | null; // 책: 두 쪽 나누는 선
  dewarp?: boolean; // 책: 휜 페이지 펴기 (undefined면 스위치 숨김)
};

const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
/** 책등을 못 찾았을 때: 위·아래 변의 가운데 */
const midSplit = (q: Quad): Split => [mid(q[0], q[1]), mid(q[3], q[2])];

let lastOrder = 0;
const nextOrder = () => (lastOrder = Math.max(Date.now(), lastOrder + 1));

/** 원근 보정 + 필터(Worker) → 저장. 원본과 설정도 남겨 나중에 다시 보정할 수 있게 한다. */
async function processAndSave(e: { original: Blob; id?: string; createdAt?: number }, quad: Quad, filter: Filter, dewarp?: boolean): Promise<Page> {
  const r = await scan.process(e.original, quad, filter, !!dewarp);
  const page: Page = {
    id: e.id ?? crypto.randomUUID(),
    createdAt: e.createdAt ?? nextOrder(),
    width: r.width, height: r.height, image: r.image, thumb: r.thumb,
    original: e.original, quad, filter, dewarp, dewarpFail: r.dewarpFail,
  };
  await addPage(page);
  navigator.storage?.persist?.().catch(() => {});
  return page;
}

/** 브라우저에 남겨 두는 켜기/끄기 설정. 저장이 막혀 있어도 동작한다. */
function useToggle(key: string, initial: boolean) {
  const [v, setV] = useState(() => {
    try { const s = localStorage.getItem(key); return s === null ? initial : s === '1'; } catch { return initial; }
  });
  const toggle = () => setV((x) => {
    try { localStorage.setItem(key, x ? '0' : '1'); } catch { /* 저장 불가: 이번 실행에만 적용 */ }
    return !x;
  });
  return [v, toggle] as const;
}

const AUTO_HINT: Record<AutoState, string> = {
  off: '',
  searching: '문서를 화면에 비춰 주세요',
  holding: '가만히 들고 계세요…',
  waiting: '찍었습니다 · 다음 장으로 바꿔 주세요',
};

export default function App() {
  const { videoRef, ready, error, size, onLoaded } = useCamera();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [queue, setQueue] = useState<File[]>([]); // 한 장씩 확인할 남은 사진
  const [importing, setImporting] = useState<File[] | null>(null); // 여러 장 불러오기 방법 고르는 중
  const [viewing, setViewing] = useState<{ id: string; url: string; index: number; note?: string } | null>(null);
  const [pdf, setPdf] = useState<{ file: File; pages: number; kept: boolean } | null>(null);
  const [library, setLibrary] = useState(false);
  const [sendPc, setSendPc] = useState(false);
  const [auto, toggleAuto] = useToggle('os-auto', false);
  const [multi, toggleMulti] = useToggle('os-multi', false);
  const [book, toggleBook] = useToggle('os-book', false);
  const overlay = !!(editing || viewing || importing || pdf || library);
  const { quad: liveQuad, motion, status: detect, retry: retryDetect, hint } = useLiveQuad(videoRef, ready && !overlay, book);
  const [thumbs, setThumbs] = useState<Thumb[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);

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

  function showThumb(p: Page) {
    const t: Thumb = { id: p.id, url: URL.createObjectURL(p.thumb), warn: !!p.dewarpFail };
    if (p.dewarpFail) setMessage(`휜 페이지 펴기 실패(${p.dewarpFail}) · 원근 보정만 적용했습니다`);
    setThumbs((ts) => {
      const i = ts.findIndex((x) => x.id === p.id);
      if (i < 0) return [...ts, t];
      URL.revokeObjectURL(ts[i].url);
      return ts.map((x, j) => (j === i ? t : x));
    });
    requestAnimationFrame(() => stripRef.current?.scrollTo({ left: 1e6, behavior: 'smooth' }));
  }

  async function capture() {
    const r = await scan.capture(await grabFrames(videoRef.current!, multi ? STACK_FRAMES : 1), book);
    if (multi) setMessage(r.used > 1 ? `겹쳐 찍기: ${r.total}장 중 ${r.used}장 사용` : '흔들림이 커서 한 장만 사용했습니다');
    return r;
  }

  const shoot = () => exclusive(async () => {
    if (!ready) return;
    const r = await capture();
    // 흔들림·빛 반사: 다시 찍을지 묻는다. 확인하면 모서리 맞추기를 열지 않는다.
    if (r.warn && confirm(r.warn === 'blur' ? WARN_TEXT.blur : `${WARN_TEXT.glare}. 다시 찍을까요?`)) return;
    setEditing(editingFor(r, r.original, false));
  }, '촬영에 실패했습니다.');

  /** 찾은 결과로 모서리 맞추기 상태를 만든다. 책 모드면 나누는 선과 펴기를 켠다. */
  function editingFor(r: { width: number; height: number; quad: Quad | null; split: Split | null }, original: Blob, fromFile: boolean): Editing {
    const quad = r.quad ?? defaultQuad(r.width, r.height, fromFile ? 0 : 0.08);
    return {
      original, width: r.width, height: r.height, quad, filter: 'sharp', fromFile,
      ...(book ? { split: r.split ?? midSplit(quad), dewarp: true } : {}),
    };
  }

  /** 확인 없이 저장 (자동 촬영, 여러 장 자동 보정). 책이면 두 쪽으로 나눠 편다. */
  async function saveAuto(original: Blob, quad: Quad, split: Split | null) {
    const quads = book ? splitQuad(quad, split ?? midSplit(quad)) : [quad];
    for (const q of quads) showThumb(await processAndSave({ original }, q, 'sharp', book || undefined));
  }

  // 자동 촬영은 모서리 확인 없이 바로 보정해 추가한다. 어긋나면 페이지 보기에서 고친다.
  const autoShoot = async () => {
    let ok = true;
    await exclusive(async () => {
      if (!ready || overlay) return;
      const r = await capture();
      if (!r.quad) { setMessage('문서를 놓쳤습니다. 다시 맞춰 주세요.'); return; }
      if (r.warn === 'blur') { ok = false; setMessage('흔들렸어요 · 다시 찍습니다'); return; } // 저장하지 않고 다시 멈추면 찍는다
      await saveAuto(r.original, r.quad, r.split);
    }, '자동 촬영에 실패했습니다.');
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
    setMessage(missed ? `${list.length}장 추가 · ${missed}장은 문서를 못 찾아 사진 전체를 썼습니다` : `${list.length}장 추가했습니다`);
  }, '사진을 불러오지 못했습니다.');

  /** 모서리 맞추기를 닫고, 한 장씩 확인 중이면 다음 사진을 연다. 그사이 다른 편집이 열렸으면 그대로 둔다. */
  async function nextEdit(done: Editing | null) {
    const [next, ...rest] = queue;
    setQueue(rest);
    if (next) await exclusive(() => editFile(next), '사진을 불러오지 못했습니다.');
    else setEditing((cur) => (cur === done ? null : cur));
  }

  async function confirmEdit(quad: Quad, filter: Filter, opts: { split: Split | null; dewarp: boolean }) {
    if (!editing) return;
    const dewarp = editing.dewarp === undefined ? undefined : opts.dewarp;
    try {
      const quads = opts.split ? splitQuad(quad, opts.split) : [quad];
      for (const q of quads) {
        const page = await processAndSave(editing, q, filter, dewarp);
        showThumb(page);
        if (viewing?.id === page.id) {
          URL.revokeObjectURL(viewing.url);
          setViewing({ ...viewing, url: URL.createObjectURL(page.image), note: page.dewarpFail });
        }
      }
      await nextEdit(editing);
    } catch {
      setMessage('보정에 실패했습니다.');
    }
  }

  async function open(index: number) {
    const page = await getPage(thumbs[index].id);
    if (page) setViewing({ id: page.id, index, url: URL.createObjectURL(page.image), note: page.dewarpFail });
  }

  function close() {
    if (viewing) URL.revokeObjectURL(viewing.url);
    setViewing(null);
  }

  async function reedit() {
    if (!viewing) return;
    const page = await getPage(viewing.id);
    if (!page) return;
    const original = page.original ?? page.image;
    // M1에서 찍은 페이지는 원본이 따로 없다: 결과 이미지 전체를 원본으로 쓴다.
    const { width: w, height: h } = page.original ? await scan.find(original) : page;
    setEditing({
      original, width: w, height: h, id: page.id, createdAt: page.createdAt,
      quad: page.quad ?? defaultQuad(w, h, 0), filter: page.filter ?? 'original',
      dewarp: page.dewarp ?? (book ? false : undefined),
    });
  }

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
    await deletePage(viewing.id);
    setThumbs((ts) => ts.filter((t) => {
      if (t.id === viewing.id) URL.revokeObjectURL(t.url);
      return t.id !== viewing.id;
    }));
    close();
  }

  const savePdf = () => exclusive(async () => {
    setMessage('PDF 만드는 중…');
    const pages = await listPages();
    const blob = await makePdf(pages);
    const file = new File([blob], timestampName('pdf'), { type: 'application/pdf' });
    // 보관함에 남긴다. 저장 공간이 모자라 실패해도 공유·저장은 그대로 할 수 있다.
    const kept = await putDoc({ id: crypto.randomUUID(), name: file.name.replace(/\.pdf$/, ''), createdAt: Date.now(), pages: pages.length, size: blob.size, blob })
      .then(() => true, () => false);
    navigator.storage?.persist?.().catch(() => {});
    setMessage(null);
    setPdf({ file, pages: pages.length, kept });
  }, 'PDF를 만들지 못했습니다.');

  async function share() {
    if (!pdf) return;
    const r = await shareFile(pdf.file);
    if (r === 'failed') setMessage('공유하지 못했습니다. 기기에 저장을 눌러 주세요.');
  }

  async function startOver() {
    if (!confirm(`찍은 ${thumbs.length}쪽을 모두 지울까요? 되돌릴 수 없습니다.`)) return;
    await clearPages();
    thumbs.forEach((t) => URL.revokeObjectURL(t.url));
    setThumbs([]);
    setPdf(null);
  }

  return (
    <div className="app">
      <header className="app-header">
        <span className="logo">Open Scanner</span>
        <span className="header-info" />
        <button className="pill" aria-pressed={multi} onClick={toggleMulti} title="셔터 순간 여러 장을 겹쳐 노이즈를 줄입니다">겹쳐 찍기</button>
        <button className="pill" aria-pressed={auto} onClick={toggleAuto} title="문서가 잠깐 멈추면 자동으로 찍습니다">자동</button>
        <button className="pill" aria-pressed={book} onClick={toggleBook} title="펼친 책을 두 쪽으로 나누고 휜 페이지를 폅니다">책</button>
      </header>

      <main className="viewer">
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
        {auto && ready && !overlay && <p className="auto-hint" role="status">{busy ? '처리 중…' : AUTO_HINT[autoState]}</p>}
        {hint && !overlay && <p className="tilt-hint" role="status">{hint}</p>}
        {error && <p className="notice">{error}<br />아래 &lsquo;사진&rsquo;으로 이미지를 불러올 수 있습니다.</p>}
        {!error && !ready && <p className="notice">카메라를 켜는 중…</p>}
        {message && <p className="toast" role="status">{message}</p>}
        {ready && !overlay && (
          detect.kind === 'error'
            ? <button className="detect-status error" onClick={retryDetect} title="눌러서 다시 시도">인식 실패: {detect.reason}</button>
            : <span className="detect-status">{detectText(detect)}</span>
        )}
        <span className="app-version">v{__APP_VERSION__}</span>
      </main>

      <div className="strip" ref={stripRef} aria-label="찍은 페이지">
        {thumbs.length === 0 && <span className="strip-empty">찍은 페이지가 여기에 쌓입니다</span>}
        {thumbs.map((t, i) => (
          <button key={t.id} className="thumb" onClick={() => open(i)} aria-label={`${i + 1}쪽 보기`}>
            <img src={t.url} alt="" />
            <span>{i + 1}</span>
            {t.warn && <span className="warn" title="휜 페이지 펴기 실패">!</span>}
          </button>
        ))}
      </div>

      <footer className="dock">
        <div className="dock-left">
          <button className="dock-btn" onClick={() => fileRef.current?.click()} disabled={busy}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" />
            </svg>
            사진
          </button>
          <button className="dock-btn" onClick={() => setLibrary(true)} disabled={busy}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
            </svg>
            보관함
          </button>
        </div>
        <button className="shutter" onClick={shoot} disabled={!ready || busy} aria-label="촬영" />
        <button className="save" onClick={savePdf} disabled={!thumbs.length || busy}>
          PDF 저장{thumbs.length ? <small>{thumbs.length}쪽</small> : null}
        </button>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => chooseFiles(e.target.files)} />
      </footer>

      {viewing && (
        <div className="page-view" role="dialog" aria-label={`${viewing.index + 1}쪽`}>
          <header className="app-header">
            <button className="text-btn" onClick={close}>닫기</button>
            <span className="header-title">{viewing.index + 1} / {thumbs.length}</span>
            <button className="text-btn danger" onClick={remove}>삭제</button>
          </header>
          <img src={viewing.url} alt={`${viewing.index + 1}쪽`} />
          {viewing.note && <p className="page-note" role="status">휜 페이지 펴기 실패: {viewing.note}. 원근 보정만 적용했습니다.</p>}
          <footer className="page-tools">
            <button className="text-btn" onClick={() => move(-1)} disabled={viewing.index === 0} aria-label="앞으로 옮기기">◀ 앞으로</button>
            <button className="text-btn" onClick={reedit}>모서리·필터 다시</button>
            <button className="text-btn" onClick={() => move(1)} disabled={viewing.index === thumbs.length - 1} aria-label="뒤로 옮기기">뒤로 ▶</button>
          </footer>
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
              자동으로 보정<small>바로 추가합니다. 어긋난 장은 아래 목록에서 썸네일을 눌러 &lsquo;모서리·필터 다시&rsquo;로 고칠 수 있어요</small>
            </button>
            <button className="sheet-btn plain" onClick={() => setImporting(null)}>취소</button>
          </div>
        </div>
      )}

      {pdf && sendPc && (
        <SendToPc files={[pdf.file]} withPages stream={(videoRef.current?.srcObject as MediaStream | null) ?? null} onClose={() => setSendPc(false)} />
      )}

      {pdf && !sendPc && (
        <div className="sheet-back" role="dialog" aria-label="PDF 준비됨">
          <div className="sheet">
            <h2>PDF 준비됨</h2>
            <p>{pdf.pages}쪽 · {(pdf.file.size / 1e6).toFixed(1)}MB · {pdf.file.name}</p>
            <p>{pdf.kept ? '보관함에 저장했습니다. 나중에 보관함에서 다시 공유하거나 PC로 보낼 수 있어요.' : '저장 공간이 모자라 보관함에 남기지 못했습니다. 공유나 기기에 저장으로 보관해 주세요.'}</p>
            {canShareFile(pdf.file) && <button className="sheet-btn primary" onClick={share}>공유<small>파일에 저장, 메신저, 메일 등</small></button>}
            <button className={canShareFile(pdf.file) ? 'sheet-btn' : 'sheet-btn primary'} onClick={() => downloadFile(pdf.file)}>기기에 저장</button>
            <button className="sheet-btn" onClick={() => setSendPc(true)}>PC로 보내기<small>PC 브라우저의 받기 페이지로 바로 보냅니다 (Windows·Mac)</small></button>
            <button className="sheet-btn danger" onClick={startOver}>모두 지우고 새로 시작</button>
            <button className="sheet-btn plain" onClick={() => setPdf(null)}>닫기</button>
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
          cancelLabel={editing.id ? '취소' : editing.fromFile ? (queue.length ? '건너뛰기' : '취소') : '다시 찍기'}
          onCancel={() => nextEdit(editing)}
          onConfirm={confirmEdit}
        />
      )}
    </div>
  );
}
