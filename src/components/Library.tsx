// 보관함(내 스캔): 만든 PDF를 날짜·쪽수와 함께 남겨 두고, 이름 바꾸기·삭제·다시 공유, 여러 개 골라 PC로 보내기.
// 앱 밖(파일 앱 등)의 PDF·JPEG도 골라서 같은 방식으로 PC로 보낼 수 있다.
import { useEffect, useRef, useState } from 'react';
import { deleteDoc, listDocs, putDoc, type Doc } from '../store';
import { ALLOWED } from '../transfer';
import { canShareFile, downloadFile, shareFile } from '../utils/share';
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

export function Library({ stream, onClose }: Props) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sending, setSending] = useState<File[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    listDocs().then(setDocs, () => { setDocs([]); setMessage('보관함을 불러오지 못했습니다.'); });
  }, []);

  const toggle = (id: string) => setPicked((s) => {
    const n = new Set(s);
    if (!n.delete(id)) n.add(id);
    return n;
  });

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

  async function share(d: Doc) {
    const f = docFile(d);
    if (!canShareFile(f)) return downloadFile(f);
    if ((await shareFile(f)) === 'failed') setMessage('공유하지 못했습니다.');
  }

  function pickFiles(list: FileList | null) {
    const { ok, skipped } = sendable(Array.from(list ?? []));
    if (fileRef.current) fileRef.current.value = '';
    setMessage(skipped ? `PDF·JPEG가 아닌 ${skipped}개는 뺐습니다` : null);
    if (ok.length) setSending(ok);
  }

  const chosen = (docs ?? []).filter((d) => picked.has(d.id));

  return (
    <div className="library" role="dialog" aria-label="보관함">
      <header className="app-header">
        <button className="text-btn" onClick={onClose}>닫기</button>
        <span className="header-title">보관함{docs?.length ? ` ${docs.length}` : ''}</span>
        <span className="header-spacer" />
      </header>
      <ul className="doc-list" aria-label="내 스캔">
        {docs?.length === 0 && <li className="doc-empty">아직 없습니다. 찍고 &lsquo;PDF 저장&rsquo;을 누르면 여기에 남습니다.</li>}
        {docs?.map((d) => (
          <li key={d.id} className="doc">
            <label className="doc-main">
              <input type="checkbox" checked={picked.has(d.id)} onChange={() => toggle(d.id)} aria-label={`${d.name} 고르기`} />
              <span>
                <b>{d.name}</b>
                <small>{new Date(d.createdAt).toLocaleString()} · {d.pages}쪽 · {(d.size / 1e6).toFixed(1)}MB</small>
              </span>
            </label>
            <div className="doc-tools">
              <button className="text-btn" onClick={() => share(d)} aria-label={`${d.name} 공유`}>공유</button>
              <button className="text-btn" onClick={() => rename(d)} aria-label={`${d.name} 이름 바꾸기`}>이름</button>
              <button className="text-btn danger" onClick={() => remove(d)} aria-label={`${d.name} 삭제`}>삭제</button>
            </div>
          </li>
        ))}
      </ul>
      {message && <p className="library-msg" role="status">{message}</p>}
      <footer className="library-tools">
        <button className="sheet-btn primary" disabled={!chosen.length} onClick={() => setSending(chosen.map(docFile))}>
          PC로 보내기{chosen.length ? ` (${chosen.length}개)` : ''}
          <small>{chosen.length ? 'PC 브라우저의 받기 페이지로 바로 보냅니다' : '보낼 스캔을 골라 주세요'}</small>
        </button>
        <button className="sheet-btn" onClick={() => fileRef.current?.click()}>
          파일에서 골라 보내기<small>파일 앱 등에 저장해 둔 PDF·JPEG</small>
        </button>
        <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg" multiple hidden onChange={(e) => pickFiles(e.target.files)} />
      </footer>
      {sending && <SendToPc files={sending} stream={stream} onClose={() => setSending(null)} />}
    </div>
  );
}
