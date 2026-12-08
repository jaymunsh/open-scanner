// 보관함(내 스캔): 만든 PDF를 날짜·쪽수와 함께 남겨 두고, 이름 바꾸기·삭제·다시 공유, 여러 개 골라 PC로 보내기.
// 앱 밖(파일 앱 등)의 PDF·JPEG도 골라서 같은 방식으로 PC로 보낼 수 있다.
import { useEffect, useRef, useState } from 'react';
import { deleteDoc, listDocs, putDoc, type Doc } from '../store';
import { ALLOWED } from '../transfer';
import { canShareFile, downloadFile, shareFile } from '../utils/share';
import { Icon } from './icons';
import { SendToPc } from './SendToPc';

const docFile = (d: Doc) => new File([d.blob], `${d.name}.pdf`, { type: 'application/pdf' });

/** 파일 앱에서 고른 것 중 PDF·JPEG만. 종류가 비어 오는 경우(iOS 등)는 확장자로 판단한다. */
export function sendable(files: File[]): { ok: File[]; skipped: number } {
  const ok: File[] = [];
  for (const f of files) {
    const ext = f.name.toLowerCase().match(/\.[^.]+$/)?.[0];
    const type = ALLOWED[f.type] ? f.type : ext === '.pdf' ? 'application/pdf' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : null;
    if (type) ok.push(type === f.type ? f : new File([f], f.name, { type }));
  }
  return { ok, skipped: files.length - ok.length };
}

type Props = { stream: MediaStream | null; onClose: () => void };

const LONG_PRESS_MS = 450;
/** 12월 9일 14:05 (올해가 아니면 2025년 12월 9일 14:05) */
function fmtDate(t: number) {
  const d = new Date(t), p = (n: number) => String(n).padStart(2, '0');
  const y = d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}년 `;
  return `${y}${d.getMonth() + 1}월 ${d.getDate()}일 ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function Library({ stream, onClose }: Props) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [query, setQuery] = useState('');
  const [sending, setSending] = useState<File[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const press = useRef<{ id: string; t: ReturnType<typeof setTimeout>; fired: boolean } | null>(null);

  useEffect(() => {
    listDocs().then(setDocs, () => { setDocs([]); setMessage('보관함을 불러오지 못했습니다.'); });
  }, []);

  // 첫 쪽 썸네일 주소 (보관함을 닫으면 정리)
  useEffect(() => {
    if (!docs) return;
    const m: Record<string, string> = {};
    for (const d of docs) if (d.thumb) m[d.id] = URL.createObjectURL(d.thumb);
    setThumbs(m);
    return () => Object.values(m).forEach(URL.revokeObjectURL);
  }, [docs]);

  const toggle = (id: string) => setPicked((s) => {
    const n = new Set(s);
    if (!n.delete(id)) n.add(id);
    return n;
  });

  function endSelecting() { setSelecting(false); setPicked(new Set()); }

  async function rename(d: Doc) {
    const name = prompt('새 이름', d.name)?.trim();
    if (!name || name === d.name) return;
    const n = { ...d, name };
    await putDoc(n);
    setDocs((ds) => ds!.map((x) => (x.id === d.id ? n : x)));
  }

  async function remove(d: Doc) {
    if (!confirm(`'${d.name}'을(를) 지울까요? 되돌릴 수 없습니다.`)) return;
    await deleteDoc(d.id);
    setDocs((ds) => ds!.filter((x) => x.id !== d.id));
    setPicked((s) => { const n = new Set(s); n.delete(d.id); return n; });
  }

  async function removePicked() {
    if (!confirm(`고른 ${picked.size}개를 지울까요? 되돌릴 수 없습니다.`)) return;
    for (const id of picked) await deleteDoc(id);
    setDocs((ds) => ds!.filter((x) => !picked.has(x.id)));
    endSelecting();
  }

  async function share(d: Doc) {
    const f = docFile(d);
    if (!canShareFile(f)) return downloadFile(f);
    if ((await shareFile(f)) === 'failed') setMessage('공유하지 못했습니다.');
  }

  /** 카드 누르기: 고르는 중이면 고르기, 아니면 PDF 열어 보기 */
  function tap(d: Doc) {
    if (press.current?.fired) return;
    if (selecting) return toggle(d.id);
    const url = URL.createObjectURL(d.blob);
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function pressStart(d: Doc) {
    if (press.current) clearTimeout(press.current.t);
    const p = { id: d.id, fired: false, t: setTimeout(() => {
      p.fired = true;
      setSelecting(true);
      setPicked((s) => new Set(s).add(d.id));
      navigator.vibrate?.(10);
    }, LONG_PRESS_MS) };
    press.current = p;
  }
  function pressEnd() { if (press.current) clearTimeout(press.current.t); setTimeout(() => { press.current = null; }); }

  function pickFiles(list: FileList | null) {
    const { ok, skipped } = sendable(Array.from(list ?? []));
    if (fileRef.current) fileRef.current.value = '';
    setMessage(skipped ? `PDF·JPEG가 아닌 ${skipped}개는 뺐습니다` : null);
    if (ok.length) setSending(ok);
  }

  const q = query.trim().toLowerCase();
  const shown = (docs ?? []).filter((d) => !q || d.name.toLowerCase().includes(q) || fmtDate(d.createdAt).includes(q));
  const chosen = (docs ?? []).filter((d) => picked.has(d.id));

  return (
    <div className="library" role="dialog" aria-label="보관함">
      <header className="app-header">
        <button className="text-btn" onClick={onClose}>닫기</button>
        <span className="header-title">보관함{docs?.length ? <small> {docs.length}</small> : null}</span>
        {docs?.length
          ? <button className="text-btn primary" onClick={() => (selecting ? endSelecting() : setSelecting(true))}>{selecting ? '완료' : '선택'}</button>
          : <span className="header-spacer" />}
      </header>
      {!!docs?.length && (
        <label className="search">
          <Icon name="search" size={18} />
          <input type="search" placeholder="이름이나 날짜로 찾기" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="보관함 검색" enterKeyHint="search" />
        </label>
      )}
      <ul className="doc-grid" aria-label="내 스캔">
        {docs?.length === 0 && (
          <li className="doc-empty">
            <svg viewBox="0 0 120 96" aria-hidden="true">
              <rect x="34" y="12" width="52" height="68" rx="4" className="paper" />
              <path className="lines" d="M44 30h32M44 40h32M44 50h22" />
              <path className="bracket" d="M22 24V12h12M98 24V12H86M22 72v12h12M98 72v12H86" />
            </svg>
            <b>아직 스캔이 없어요</b>
            <span>문서를 찍고 &lsquo;PDF 저장&rsquo;을 누르면 여기에 모여요.</span>
            <button className="sheet-btn primary" onClick={onClose}>찍으러 가기</button>
          </li>
        )}
        {!!docs?.length && !shown.length && <li className="doc-empty"><span>&lsquo;{query}&rsquo;에 맞는 스캔이 없어요.</span></li>}
        {shown.map((d) => (
          <li key={d.id} className="doc-card" aria-selected={selecting ? picked.has(d.id) : undefined}>
            <button
              className="doc-thumb"
              onClick={() => tap(d)}
              onPointerDown={() => pressStart(d)}
              onPointerUp={pressEnd}
              onPointerLeave={pressEnd}
              onPointerCancel={pressEnd}
              onContextMenu={(e) => e.preventDefault()}
              aria-label={selecting ? `${d.name} ${picked.has(d.id) ? '고름' : '고르기'}` : `${d.name} 열기`}
            >
              {thumbs[d.id] ? <img src={thumbs[d.id]} alt="" draggable={false} /> : <Icon name="doc" size={36} />}
              <span className="doc-pages">{d.pages}쪽</span>
            </button>
            {selecting && (
              <input className="doc-check" type="checkbox" checked={picked.has(d.id)} onChange={() => toggle(d.id)} aria-label={`${d.name} 고르기`} />
            )}
            <b className="doc-name">{d.name}</b>
            <small className="doc-meta">{fmtDate(d.createdAt)} · {(d.size / 1e6).toFixed(1)}MB</small>
            {!selecting && (
              <div className="doc-tools">
                <button onClick={() => share(d)} aria-label={`${d.name} 공유`}><Icon name="share" size={20} /></button>
                <button onClick={() => rename(d)} aria-label={`${d.name} 이름 바꾸기`}><Icon name="pencil" size={20} /></button>
                <button className="danger" onClick={() => remove(d)} aria-label={`${d.name} 삭제`}><Icon name="trash" size={20} /></button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {message && <p className="library-msg" role="status">{message}</p>}
      <footer className="library-tools">
        <button className="sheet-btn primary" disabled={!chosen.length} onClick={() => setSending(chosen.map(docFile))}>
          PC로 보내기{chosen.length ? ` (${chosen.length}개)` : ''}
          <small>{chosen.length ? 'PC 브라우저의 받기 페이지로 바로 보내요' : '보낼 스캔을 길게 눌러 고르세요'}</small>
        </button>
        {selecting
          ? <button className="sheet-btn danger" disabled={!chosen.length} onClick={removePicked}>고른 {chosen.length}개 삭제</button>
          : <button className="sheet-btn" onClick={() => fileRef.current?.click()}>
              파일에서 골라 보내기<small>파일 앱 등에 저장해 둔 PDF·JPEG</small>
            </button>}
        <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg" multiple hidden onChange={(e) => pickFiles(e.target.files)} />
      </footer>
      {sending && <SendToPc files={sending} stream={stream} onClose={() => setSending(null)} />}
    </div>
  );
}
