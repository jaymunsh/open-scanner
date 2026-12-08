import { useEffect, useRef, useState } from 'react';
import { useCamera } from './camera/useCamera';
import { Editor } from './components/Editor';
import { DETECT_SIZE, defaultQuad, detectQuad, warpQuad, type Quad } from './scan/detect';
import { applyFilter, type Filter } from './scan/enhance';
import { loadOpenCV } from './scan/opencv';
import { useLiveQuad } from './scan/useLiveQuad';
import { addPage, deletePage, getPage, listPages, type Page } from './store';
import { loadImageFile, toCanvas, toJpeg } from './utils/image';

type Thumb = { id: string; url: string };
/** 모서리 맞추기 중인 사진. id가 있으면 이미 저장된 페이지를 다시 보정하는 중. */
type Editing = { image: HTMLCanvasElement; quad: Quad; filter: Filter; id?: string; createdAt?: number; original?: Blob };

/** 원본에서 문서를 찾는다. 못 찾으면 사진 거의 전체. */
async function findQuad(c: HTMLCanvasElement): Promise<Quad> {
  try {
    const cv = await loadOpenCV();
    const k = DETECT_SIZE / Math.min(c.width, c.height);
    const q = detectQuad(cv, toCanvas(c, c.width, c.height, Math.round(Math.max(c.width, c.height) * k)));
    if (q) return q.map((p) => ({ x: p.x / k, y: p.y / k })) as Quad;
  } catch { /* OpenCV를 못 불러오면 손으로 맞춘다 */ }
  return defaultQuad(c.width, c.height);
}

async function fileToCanvas(f: Blob): Promise<HTMLCanvasElement> {
  const img = await loadImageFile(f);
  const c = toCanvas(img, img.width, img.height);
  if ('close' in img) img.close();
  return c;
}

/** 원근 보정 + 필터 → 저장. 원본과 설정도 남겨 나중에 다시 보정할 수 있게 한다. */
async function processAndSave(e: Omit<Editing, 'quad' | 'filter'>, quad: Quad, filter: Filter): Promise<Page> {
  const cv = await loadOpenCV();
  const out = applyFilter(cv, warpQuad(cv, e.image, quad), filter);
  const page: Page = {
    id: e.id ?? crypto.randomUUID(),
    createdAt: e.createdAt ?? Date.now(),
    width: out.width,
    height: out.height,
    image: await toJpeg(out),
    thumb: await toJpeg(toCanvas(out, out.width, out.height, 240), 0.8),
    original: e.original ?? await toJpeg(e.image),
    quad,
    filter,
  };
  await addPage(page);
  navigator.storage?.persist?.().catch(() => {});
  return page;
}

export default function App() {
  const { videoRef, ready, error, size, onLoaded } = useCamera();
  const [editing, setEditing] = useState<Editing | null>(null);
  const [viewing, setViewing] = useState<{ id: string; url: string; index: number } | null>(null);
  const { cv, quad: liveQuad } = useLiveQuad(videoRef, ready && !editing && !viewing);
  const [thumbs, setThumbs] = useState<Thumb[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listPages()
      .then((ps) => setThumbs(ps.map((p) => ({ id: p.id, url: URL.createObjectURL(p.thumb) }))))
      .catch(() => setMessage('저장된 페이지를 불러오지 못했습니다.'));
  }, []);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 2500);
    return () => clearTimeout(t);
  }, [message]);

  function showThumb(p: Page) {
    const url = URL.createObjectURL(p.thumb);
    setThumbs((ts) => {
      const i = ts.findIndex((t) => t.id === p.id);
      if (i < 0) return [...ts, { id: p.id, url }];
      URL.revokeObjectURL(ts[i].url);
      return ts.map((t, j) => (j === i ? { id: p.id, url } : t));
    });
    requestAnimationFrame(() => stripRef.current?.scrollTo({ left: 1e6, behavior: 'smooth' }));
  }

  async function shoot() {
    const v = videoRef.current;
    if (!v || !ready || busy) return;
    setBusy(true);
    try {
      const image = toCanvas(v, v.videoWidth, v.videoHeight);
      setEditing({ image, quad: await findQuad(image), filter: 'sharp' });
    } catch {
      setMessage('촬영에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  }

  async function importFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      const list = Array.from(files);
      if (list.length === 1) {
        const image = await fileToCanvas(list[0]);
        setEditing({ image, quad: await findQuad(image), filter: 'sharp', original: list[0] });
      } else {
        // 여러 장은 자동으로 찾아 보정한다. 어긋난 것은 페이지 보기에서 다시 맞춘다.
        for (const f of list) {
          const image = await fileToCanvas(f);
          showThumb(await processAndSave({ image, original: f }, await findQuad(image), 'sharp'));
        }
      }
    } catch {
      setMessage('사진을 불러오지 못했습니다.');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function confirmEdit(quad: Quad, filter: Filter) {
    if (!editing) return;
    try {
      const page = await processAndSave(editing, quad, filter);
      showThumb(page);
      if (viewing?.id === page.id) {
        URL.revokeObjectURL(viewing.url);
        setViewing({ ...viewing, url: URL.createObjectURL(page.image) });
      }
      setEditing(null);
    } catch {
      setMessage('보정에 실패했습니다.');
    }
  }

  async function open(index: number) {
    const page = await getPage(thumbs[index].id);
    if (page) setViewing({ id: page.id, index, url: URL.createObjectURL(page.image) });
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
    const image = await fileToCanvas(original);
    setEditing({
      image, original, id: page.id, createdAt: page.createdAt,
      quad: page.quad ?? defaultQuad(image.width, image.height, 0),
      filter: page.filter ?? 'original',
    });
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

  return (
    <div className="app">
      <header className="app-header">
        <span className="logo">Open Scanner</span>
        <span className="header-info">{ready && !cv ? '문서 인식 준비 중…' : size ? `${size.w}×${size.h}` : ''}</span>
      </header>

      <main className="viewer">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          onLoadedData={onLoaded}
          aria-label="카메라 화면"
        />
        {size && liveQuad && (
          <svg className="live-quad" viewBox={`0 0 ${size.w} ${size.h}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
            <polygon className="quad" points={liveQuad.map((p) => `${p.x},${p.y}`).join(' ')} />
          </svg>
        )}
        {error && <p className="notice">{error}<br />아래 &lsquo;사진&rsquo;으로 이미지를 불러올 수 있습니다.</p>}
        {!error && !ready && <p className="notice">카메라를 켜는 중…</p>}
        {message && <p className="toast" role="status">{message}</p>}
      </main>

      <div className="strip" ref={stripRef} aria-label="찍은 페이지">
        {thumbs.length === 0 && <span className="strip-empty">찍은 페이지가 여기에 쌓입니다</span>}
        {thumbs.map((t, i) => (
          <button key={t.id} className="thumb" onClick={() => open(i)} aria-label={`${i + 1}쪽 보기`}>
            <img src={t.url} alt="" />
            <span>{i + 1}</span>
          </button>
        ))}
      </div>

      <footer className="dock">
        <button className="dock-btn" onClick={() => fileRef.current?.click()} disabled={busy}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" />
          </svg>
          사진
        </button>
        <button className="shutter" onClick={shoot} disabled={!ready || busy} aria-label="촬영" />
        <span className="dock-count">{thumbs.length ? `${thumbs.length}쪽` : ''}</span>
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => importFiles(e.target.files)} />
      </footer>

      {viewing && (
        <div className="page-view" role="dialog" aria-label={`${viewing.index + 1}쪽`}>
          <header className="app-header">
            <button className="text-btn" onClick={close}>닫기</button>
            <span className="header-title">{viewing.index + 1} / {thumbs.length}</span>
            <button className="text-btn danger" onClick={remove}>삭제</button>
          </header>
          <img src={viewing.url} alt={`${viewing.index + 1}쪽`} />
          <footer className="page-tools">
            <button className="text-btn" onClick={reedit}>모서리·필터 다시</button>
          </footer>
        </div>
      )}

      {editing && (
        <Editor
          image={editing.image}
          quad={editing.quad}
          filter={editing.filter}
          cancelLabel={editing.original ? '취소' : '다시 찍기'}
          onCancel={() => setEditing(null)}
          onConfirm={confirmEdit}
        />
      )}
    </div>
  );
}
