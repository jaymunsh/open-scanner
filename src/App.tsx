import { useEffect, useRef, useState } from 'react';
import { useCamera } from './camera/useCamera';
import { addPage, deletePage, listPages, type Page } from './store';
import { loadImageFile, toCanvas, toJpeg } from './utils/image';

type Thumb = { id: string; url: string };

/** 원본 해상도 canvas를 JPEG 원본 + 작은 썸네일로 저장한다. */
async function savePage(c: HTMLCanvasElement): Promise<Page> {
  const page: Page = {
    id: crypto.randomUUID(),
    createdAt: Date.now(),
    width: c.width,
    height: c.height,
    image: await toJpeg(c),
    thumb: await toJpeg(toCanvas(c, c.width, c.height, 240), 0.8),
  };
  await addPage(page);
  navigator.storage?.persist?.().catch(() => {});
  return page;
}

export default function App() {
  const { videoRef, ready, error, size, onLoaded } = useCamera();
  const [thumbs, setThumbs] = useState<Thumb[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [viewing, setViewing] = useState<{ id: string; url: string; index: number } | null>(null);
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

  async function store(c: HTMLCanvasElement) {
    const p = await savePage(c);
    setThumbs((ts) => [...ts, { id: p.id, url: URL.createObjectURL(p.thumb) }]);
    requestAnimationFrame(() => stripRef.current?.scrollTo({ left: 1e6, behavior: 'smooth' }));
  }

  async function shoot() {
    const v = videoRef.current;
    if (!v || !ready || busy) return;
    setBusy(true);
    try {
      await store(toCanvas(v, v.videoWidth, v.videoHeight));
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
      for (const f of Array.from(files)) {
        const img = await loadImageFile(f);
        await store(toCanvas(img, img.width, img.height));
        if ('close' in img) img.close();
      }
    } catch {
      setMessage('사진을 불러오지 못했습니다.');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function open(index: number) {
    const id = thumbs[index].id;
    const page = (await listPages()).find((p) => p.id === id);
    if (page) setViewing({ id, index, url: URL.createObjectURL(page.image) });
  }

  function close() {
    if (viewing) URL.revokeObjectURL(viewing.url);
    setViewing(null);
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
        <span className="header-info">{size ? `${size.w}×${size.h}` : ''}</span>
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
        </div>
      )}
    </div>
  );
}
