// 보관함: 작업 공간 목록 → 공간 안 문서. 최근 문서, 정렬, 전체 공간 검색, 여러 개 골라 옮기기·삭제·PC로 보내기.
// 앱 밖(파일 앱 등)의 PDF·JPEG도 골라서 같은 방식으로 PC로 보낼 수 있다.
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_SPACE, deleteDocs, deleteSpace, docTime, listDocs, moveDocs, putDoc, putSpace, stripOriginals, usage, type Doc, type Space, type Usage } from '../store';
import { ALLOWED } from '../transfer';
import { DocSheet, fmtSize } from './DocSheet';
import { editable, ExportSheet } from './Export';
import { isQuality } from '../export';
import { Icon } from './icons';
import { SendToPc } from './SendToPc';
import { Sheet } from './Sheet';
import { spaceDefaults, SpaceEditor, SpaceMark, SpacePicker } from './Spaces';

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

type Props = {
  spaces: Space[];
  current: string; // 촬영 화면에서 고른 공간
  view: string | null; // 처음 열 공간. null이면 공간 목록
  stream: MediaStream | null;
  onClose: () => void;
  /** 공간을 만들거나 고치거나 지운 뒤: 목록을 다시 읽는다 */
  onSpaces: () => Promise<unknown>;
  /** 문서를 열어 쪽을 고친다. view는 닫을 때 돌아올 곳 */
  onOpen: (doc: Doc, view: string | null) => void;
  /** 이 공간을 골라 촬영 화면으로 */
  onShoot: (space: Space) => void;
  /** 고른 순서대로 새 문서 하나로 합쳐 연다. keep: 원본 문서를 남긴다 */
  onMerge: (docs: Doc[], keep: boolean, view: string | null) => void;
};

type Sheets =
  | { kind: 'doc'; doc: Doc }
  | { kind: 'strip'; doc: Doc; bytes: number }
  | { kind: 'move'; docs: Doc[] }
  | { kind: 'newSpace'; docs: Doc[] } // 옮기기 중에 새 공간을 만들어 바로 옮긴다
  | { kind: 'delete'; docs: Doc[] }
  | { kind: 'export'; docs: Doc[] }
  | { kind: 'merge'; docs: Doc[]; keep: boolean }
  | { kind: 'space'; space: Space | null };

const LONG_PRESS_MS = 450;
const RECENT = 8;
/** 12월 9일 14:05 (올해가 아니면 2025년 12월 9일 14:05) */
function fmtDate(t: number) {
  const d = new Date(t), p = (n: number) => String(n).padStart(2, '0');
  const y = d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}년 `;
  return `${y}${d.getMonth() + 1}월 ${d.getDate()}일 ${p(d.getHours())}:${p(d.getMinutes())}`;
}
const SORT_KEY = 'os-sort';
type Sort = 'date' | 'name';

export function Library({ spaces, current, view: initialView, stream, onClose, onSpaces, onOpen, onShoot, onMerge }: Props) {
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [view, setView] = useState(initialView);
  const [sort, setSortState] = useState<Sort>(() => { try { return localStorage.getItem(SORT_KEY) === 'name' ? 'name' : 'date'; } catch { return 'date'; } });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [query, setQuery] = useState('');
  const [sheet, setSheet] = useState<Sheets | null>(null);
  const [sending, setSending] = useState<File[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [used, setUsed] = useState<Usage | null>(null); // 문서 시트에 연 문서가 기기에서 차지하는 용량
  const fileRef = useRef<HTMLInputElement>(null);
  const press = useRef<{ id: string; t: ReturnType<typeof setTimeout>; fired: boolean } | null>(null);

  const reload = () => listDocs().then(setDocs, () => { setDocs([]); setMessage('보관함을 불러오지 못했습니다.'); });
  useEffect(() => { reload(); }, []);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 3000);
    return () => clearTimeout(t);
  }, [message]);

  // 첫 쪽 썸네일 주소 (보관함을 닫으면 정리)
  useEffect(() => {
    if (!docs) return;
    const m: Record<string, string> = {};
    for (const d of docs) if (d.thumb) m[d.id] = URL.createObjectURL(d.thumb);
    setThumbs(m);
    return () => Object.values(m).forEach(URL.revokeObjectURL);
  }, [docs]);

  const sheetDoc = sheet?.kind === 'doc' ? sheet.doc : null;
  useEffect(() => {
    setUsed(null);
    if (sheetDoc && editable(sheetDoc)) usage(sheetDoc).then(setUsed, () => {});
  }, [sheetDoc?.id]);

  async function strip(d: Doc, bytes: number) {
    await stripOriginals([d]).then(
      () => setMessage(`원본 사진을 지워 ${fmtSize(bytes)}를 비웠어요`),
      () => setMessage('원본 사진을 지우지 못했습니다.'),
    );
    setSheet({ kind: 'doc', doc: d });
    usage(d).then(setUsed, () => {});
  }

  const space = spaces.find((s) => s.id === view) ?? null;
  const spaceOf = (d: Doc) => spaces.find((s) => s.id === d.spaceId) ?? spaces[0];
  const qualityOf = (d: Doc) => { const q = spaceOf(d).quality; return isQuality(q) ? q : undefined; };
  const all = docs ?? [];
  const counts: Record<string, number> = {};
  for (const d of all) counts[spaceOf(d).id] = (counts[spaceOf(d).id] ?? 0) + 1;
  const q = query.trim().toLowerCase();
  const found = q ? all.filter((d) => d.name.toLowerCase().includes(q) || fmtDate(docTime(d)).includes(q) || spaceOf(d).name.toLowerCase().includes(q)) : [];
  const inSpace = space ? all.filter((d) => spaceOf(d).id === space.id) : [];
  const listed = sort === 'name' ? [...inSpace].sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true })) : inSpace;
  const chosen = inSpace.filter((d) => picked.has(d.id));
  /** 고른 순서 (Set은 넣은 순서를 지킨다) */
  const inOrder = [...picked].map((id) => inSpace.find((d) => d.id === id)).filter((d): d is Doc => !!d);

  function setSort(s: Sort) {
    try { localStorage.setItem(SORT_KEY, s); } catch { /* 이번 실행에만 */ }
    setSortState(s);
  }
  const toggle = (id: string) => setPicked((s) => {
    const n = new Set(s);
    if (!n.delete(id)) n.add(id);
    return n;
  });
  function endSelecting() { setSelecting(false); setPicked(new Set()); }
  function go(v: string | null) { endSelecting(); setQuery(''); setView(v); }

  async function rename(d: Doc, name: string) {
    const n = { ...d, name };
    await putDoc(n).then(
      () => { setDocs((ds) => ds!.map((x) => (x.id === d.id ? n : x))); setSheet((s) => (s?.kind === 'doc' && s.doc.id === d.id ? { kind: 'doc', doc: n } : s)); },
      () => setMessage('이름을 바꾸지 못했습니다.'),
    );
  }

  async function remove(list: Doc[]) {
    await deleteDocs(list).then(
      () => setMessage(list.length > 1 ? `${list.length}개를 지웠어요` : `‘${list[0].name}’을(를) 지웠어요`),
      () => setMessage('지우지 못했습니다.'),
    );
    setSheet(null);
    endSelecting();
    await reload();
  }

  async function move(list: Doc[], to: Space) {
    await moveDocs(list, to.id).then(
      () => setMessage(list.length > 1 ? `${list.length}개를 ‘${to.name}’(으)로 옮겼어요` : `‘${list[0].name}’을(를) ‘${to.name}’(으)로 옮겼어요`),
      () => setMessage('옮기지 못했습니다.'),
    );
    setSheet(null);
    endSelecting();
    await reload();
  }

  async function saveSpace(s: Space, isNew: boolean) {
    await putSpace(s);
    await onSpaces();
    setSheet(null);
    if (isNew) go(s.id);
  }

  async function removeSpace(s: Space, keep: boolean) {
    const inside = all.filter((d) => spaceOf(d).id === s.id);
    await deleteSpace(s.id, inside, keep).then(
      () => setMessage(inside.length && keep ? `‘${s.name}’을(를) 지우고 문서 ${inside.length}개를 ‘기본’으로 옮겼어요` : `‘${s.name}’ 공간을 지웠어요`),
      () => setMessage('공간을 지우지 못했습니다.'),
    );
    setSheet(null);
    go(null);
    await Promise.all([reload(), onSpaces()]);
  }

  /** 카드 누르기: 고르는 중이면 고르기, 아니면 열기 (쪽이 없는 예전 PDF는 시트) */
  function tap(d: Doc) {
    if (press.current?.fired) return;
    if (selecting) return toggle(d.id);
    if (editable(d)) onOpen(d, view);
    else setSheet({ kind: 'doc', doc: d });
  }
  function viewPdf(d: Doc) {
    const url = URL.createObjectURL(d.blob);
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function pressStart(d: Doc) {
    if (!space || q) return; // 여러 개 고르기는 공간 안에서만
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

  /** 문서 카드. where: 어느 공간인지도 보인다(검색·최근) */
  const card = (d: Doc, where: boolean) => {
    const sp = spaceOf(d);
    return (
      <li key={d.id} className="doc-card" aria-selected={selecting ? picked.has(d.id) : undefined}>
        <button
          className="doc-thumb"
          onClick={() => tap(d)}
          onPointerDown={() => pressStart(d)}
          onPointerUp={pressEnd}
          onPointerLeave={pressEnd}
          onPointerCancel={pressEnd}
          onContextMenu={(e) => e.preventDefault()}
          aria-label={selecting ? `${d.name} ${picked.has(d.id) ? '고름' : '고르기'}` : editable(d) ? `${d.name} 열기` : `${d.name} (PDF만 있어 쪽은 못 고침)`}
        >
          {thumbs[d.id] ? <img src={thumbs[d.id]} alt="" draggable={false} /> : <Icon name="doc" size={36} />}
          {!editable(d) && <span className="doc-flag">PDF만</span>}
          <span className="doc-pages">{d.pages}쪽</span>
        </button>
        {selecting && (
          <input className="doc-check" type="checkbox" checked={picked.has(d.id)} onChange={() => toggle(d.id)} aria-label={`${d.name} 고르기`} />
        )}
        <div className="doc-line">
          <div className="doc-text">
            <b className="doc-name">{d.name}</b>
            <small className="doc-meta">
              {where ? <><i className="dot" style={{ background: sp.color }} />{sp.name}</> : fmtDate(docTime(d))}
            </small>
          </div>
          {!selecting && <button className="doc-more" onClick={() => setSheet({ kind: 'doc', doc: d })} aria-label={`${d.name} 더 보기`}><Icon name="more" /></button>}
        </div>
      </li>
    );
  };

  const empty = (title: string, body: string, action: string, onAction: () => void) => (
    <div className="doc-empty">
      <svg viewBox="0 0 120 96" aria-hidden="true">
        <rect x="34" y="12" width="52" height="68" rx="4" className="paper" />
        <path className="lines" d="M44 30h32M44 40h32M44 50h22" />
        <path className="bracket" d="M22 24V12h12M98 24V12H86M22 72v12h12M98 72v12H86" />
      </svg>
      <b>{title}</b>
      <span>{body}</span>
      <button className="sheet-btn primary" onClick={onAction}>{action}</button>
    </div>
  );

  return (
    <div className="library" role="dialog" aria-label="보관함">
      <header className="app-header">
        {space
          ? <button className="text-btn back" onClick={() => go(null)}><Icon name="left" size={22} />보관함</button>
          : <button className="text-btn" onClick={onClose}>닫기</button>}
        <span className="header-title">
          {selecting ? `${chosen.length}개 고름` : space ? <><i className="dot" style={{ background: space.color }} />{space.name}<small> {inSpace.length}</small></> : '보관함'}
        </span>
        {space && inSpace.length > 0
          ? <button className="text-btn primary" onClick={() => (selecting ? endSelecting() : setSelecting(true))}>{selecting ? '완료' : '선택'}</button>
          : <span className="header-spacer" />}
      </header>

      <label className="search">
        <Icon name="search" size={18} />
        <input type="search" placeholder="모든 공간에서 이름·날짜로 찾기" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="보관함 검색" enterKeyHint="search" />
      </label>

      <div className="lib-body">
        {q ? (
          <section aria-label="검색 결과">
            <h3>모든 공간에서 찾은 문서 <small>{found.length}</small></h3>
            {found.length
              ? <ul className="doc-grid" aria-label="찾은 문서">{found.map((d) => card(d, true))}</ul>
              : <p className="lib-none">&lsquo;{query.trim()}&rsquo;에 맞는 문서가 없어요.</p>}
          </section>
        ) : space ? (
          <>
            <div className="list-bar">
              <div className="segment" role="radiogroup" aria-label="정렬">
                <button role="radio" aria-checked={sort === 'date'} onClick={() => setSort('date')}>최신순</button>
                <button role="radio" aria-checked={sort === 'name'} onClick={() => setSort('name')}>이름순</button>
              </div>
              <button className="bar-btn" onClick={() => setSheet({ kind: 'space', space })}><Icon name="settings" size={20} />공간 설정</button>
            </div>
            {docs && !inSpace.length
              ? empty('이 공간은 아직 비어 있어요', '여기서 찍고 ‘PDF 저장’을 누르면 이 공간에 모여요.', '이 공간에 찍기', () => onShoot(space))
              : <ul className="doc-grid" aria-label="내 스캔">{listed.map((d) => card(d, false))}</ul>}
          </>
        ) : (
          <>
            {all.length > 0 && (
              <section aria-label="최근 문서">
                <h3>최근 문서</h3>
                <ul className="doc-grid recent">{all.slice(0, RECENT).map((d) => card(d, true))}</ul>
              </section>
            )}
            <section aria-label="작업 공간">
              <h3>작업 공간</h3>
              <ul className="space-list" role="list">
                {spaces.map((s) => (
                  <li key={s.id}>
                    <button className="space-row" onClick={() => go(s.id)} aria-label={`${s.name} 공간 열기, 문서 ${counts[s.id] ?? 0}개`}>
                      <SpaceMark color={s.color} />
                      <span className="space-text">
                        <b>{s.name}{s.id === current && <em>지금 찍는 곳</em>}</b>
                        <small>{['문서 ' + (counts[s.id] ?? 0) + '개', spaceDefaults(s)].filter(Boolean).join(' · ')}</small>
                      </span>
                      <Icon name="right" size={20} />
                    </button>
                  </li>
                ))}
                <li>
                  <button className="space-row" onClick={() => setSheet({ kind: 'space', space: null })}>
                    <SpaceMark color="var(--muted)" icon="plus" />
                    <span className="space-text"><b>새 작업 공간</b><small>영수증, 계약서, 공부 자료처럼 나눠 담아요</small></span>
                  </button>
                </li>
              </ul>
            </section>
            {docs && !all.length && empty('아직 스캔이 없어요', '문서를 찍고 ‘PDF 저장’을 누르면 고른 작업 공간에 모여요.', '찍으러 가기', onClose)}
            <button className="link-btn" onClick={() => fileRef.current?.click()}>
              <Icon name="pc" size={20} />파일 앱의 PDF·JPEG를 PC로 보내기
            </button>
          </>
        )}
      </div>

      {message && <p className="toast fixed" role="status">{message}</p>}

      {space && !q && (selecting ? (
        <footer className="library-tools select">
          <button className="export-btn" disabled={!chosen.length} onClick={() => setSheet({ kind: 'export', docs: chosen })} aria-label={`고른 ${chosen.length}개 내보내기`}><Icon name="share" />내보내기</button>
          <button className="export-btn" disabled={inOrder.length < 2 || !inOrder.every(editable)} onClick={() => setSheet({ kind: 'merge', docs: inOrder, keep: true })} aria-label={`고른 ${chosen.length}개 합치기`}><Icon name="merge" />합치기</button>
          <button className="export-btn" disabled={!chosen.length} onClick={() => setSheet({ kind: 'move', docs: chosen })} aria-label={`고른 ${chosen.length}개 옮기기`}><Icon name="move" />옮기기</button>
          <button className="export-btn danger" disabled={!chosen.length} onClick={() => setSheet({ kind: 'delete', docs: chosen })} aria-label={`고른 ${chosen.length}개 삭제`}><Icon name="trash" />삭제</button>
        </footer>
      ) : inSpace.length > 0 && (
        <footer className="library-tools">
          <button className="sheet-btn primary row" onClick={() => onShoot(space)}><Icon name="camera" />이 공간에 찍기</button>
        </footer>
      ))}
      <input ref={fileRef} type="file" accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg" multiple hidden onChange={(e) => pickFiles(e.target.files)} />

      {sheetDoc && (
        <DocSheet
          key={sheetDoc.id}
          title="문서"
          doc={sheetDoc}
          note={<><i className="dot" style={{ background: spaceOf(sheetDoc).color }} />{spaceOf(sheetDoc).name} · {fmtDate(docTime(sheetDoc))}</>}
          stream={stream}
          spaceQuality={qualityOf(sheetDoc)}
          onRename={(name) => rename(sheetDoc, name)}
          onClose={() => setSheet(null)}
        >
          {editable(sheetDoc) ? (
            <button className="sheet-btn" onClick={() => onOpen(sheetDoc, view)}>
              열어서 고치기
              <small>{used && !used.originals ? '회전·순서·삭제, 쪽 추가 (원본 사진이 없어 모서리·필터는 다시 못 맞춰요)' : '모서리·필터·회전·순서·삭제, 쪽 추가'}</small>
            </button>
          ) : (
            <>
              <p className="sheet-warn" role="note">
                <b>쪽을 고칠 수 없는 문서예요.</b> 예전 버전에서 만든 PDF라 쪽 사진이 남아 있지 않아요. 모서리·필터·순서를 고치거나 쪽을 더할 수 없고, 이름 바꾸기·옮기기·공유·삭제는 돼요.
              </p>
              <button className="sheet-btn" onClick={() => viewPdf(sheetDoc)}>PDF 열어 보기</button>
            </>
          )}
          <button className="sheet-btn" onClick={() => setSheet({ kind: 'move', docs: [sheetDoc] })}>다른 공간으로 옮기기</button>
          {used && (
            <button className="sheet-btn" disabled={!used.originals} onClick={() => setSheet({ kind: 'strip', doc: sheetDoc, bytes: used.originals })}>
              원본 사진 지워 용량 줄이기
              <small>{used.originals
                ? `기기에서 ${fmtSize(used.bytes)} 차지 · 지우면 ${fmtSize(used.originals)}가 비워져요`
                : `기기에서 ${fmtSize(used.bytes)} 차지 · 원본 사진은 이미 없어요`}</small>
            </button>
          )}
          <button className="sheet-btn danger" onClick={() => setSheet({ kind: 'delete', docs: [sheetDoc] })}>삭제</button>
        </DocSheet>
      )}

      {sheet?.kind === 'export' && (
        <ExportSheet docs={sheet.docs} spaceQuality={qualityOf(sheet.docs[0])} onPc={(f) => { setSheet(null); setSending(f); }} onClose={() => setSheet(null)} />
      )}

      {sheet?.kind === 'merge' && (
        <Sheet label="문서 합치기" onClose={() => setSheet(null)}>
          <h2>문서 {sheet.docs.length}개를 하나로 합칠까요?</h2>
          <p>고른 순서대로 이어 붙여 &lsquo;{sheet.docs[0].name} 외 {sheet.docs.length - 1}개&rsquo;를 이 공간에 만들고 바로 열어요. 순서 바꾸기·빼기는 연 뒤에 해요.</p>
          <ol className="merge-list">
            {sheet.docs.map((d) => <li key={d.id}>{d.name} <small>{d.pages}쪽</small></li>)}
          </ol>
          <div className="segment" role="radiogroup" aria-label="원본 문서">
            <button role="radio" aria-checked={sheet.keep} onClick={() => setSheet({ ...sheet, keep: true })}>원본 문서 남기기</button>
            <button role="radio" aria-checked={!sheet.keep} onClick={() => setSheet({ ...sheet, keep: false })}>합친 뒤 원본 지우기</button>
          </div>
          <p className="sheet-note">{sheet.keep ? '원본 문서는 그대로 두고 사본으로 합쳐요.' : '원본 문서는 보관함에서 빠져요. 합친 직후 잠깐은 되돌릴 수 있어요.'}</p>
          <button className="sheet-btn primary center" onClick={() => onMerge(sheet.docs, sheet.keep, view)}>{sheet.docs.reduce((n, d) => n + d.pages, 0)}쪽 합치기</button>
          <button className="sheet-btn plain" onClick={() => setSheet(null)}>취소</button>
        </Sheet>
      )}

      {sheet?.kind === 'move' && (
        <SpacePicker
          title={sheet.docs.length > 1 ? `${sheet.docs.length}개를 어디로 옮길까요?` : '어디로 옮길까요?'}
          spaces={spaces}
          counts={counts}
          hide={sheet.docs[0].spaceId}
          onPick={(s) => move(sheet.docs, s)}
          onNew={() => setSheet({ kind: 'newSpace', docs: sheet.docs })}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet?.kind === 'newSpace' && (
        <SpaceEditor
          space={null}
          taken={spaces.map((s) => s.name)}
          onSave={async (s) => { await putSpace(s); await onSpaces(); await move(sheet.docs, s); }}
          onClose={() => setSheet({ kind: 'move', docs: sheet.docs })}
        />
      )}

      {sheet?.kind === 'delete' && (
        <Sheet label="문서 지우기" onClose={() => setSheet(null)}>
          <h2>{sheet.docs.length > 1 ? `고른 ${sheet.docs.length}개를 지울까요?` : `‘${sheet.docs[0].name}’을(를) 지울까요?`}</h2>
          <p>PDF와 쪽 사진이 모두 지워져요. 되돌릴 수 없어요. ({fmtSize(sheet.docs.reduce((n, d) => n + d.size, 0))})</p>
          <button className="sheet-btn danger center" onClick={() => remove(sheet.docs)}>지우기</button>
          <button className="sheet-btn plain" onClick={() => setSheet(null)}>취소</button>
        </Sheet>
      )}

      {sheet?.kind === 'strip' && (
        <Sheet label="원본 사진 지우기" onClose={() => setSheet({ kind: 'doc', doc: sheet.doc })}>
          <h2>&lsquo;{sheet.doc.name}&rsquo;의 원본 사진을 지울까요?</h2>
          <p>{fmtSize(sheet.bytes)}를 비워요. PDF와 보정된 쪽은 그대로 남고, 회전·순서·삭제·쪽 추가도 계속 돼요. 다만 모서리를 처음부터 다시 맞추거나 필터를 바꿀 수는 없게 돼요. 되돌릴 수 없어요.</p>
          <button className="sheet-btn danger center" onClick={() => strip(sheet.doc, sheet.bytes)}>원본 사진 지우기</button>
          <button className="sheet-btn plain" onClick={() => setSheet({ kind: 'doc', doc: sheet.doc })}>취소</button>
        </Sheet>
      )}

      {sheet?.kind === 'space' && (
        <SpaceEditor
          space={sheet.space}
          taken={spaces.filter((s) => s.id !== sheet.space?.id).map((s) => s.name)}
          docCount={sheet.space ? counts[sheet.space.id] ?? 0 : 0}
          onSave={(s) => saveSpace(s, !sheet.space)}
          onDelete={sheet.space && sheet.space.id !== DEFAULT_SPACE ? (keep) => removeSpace(sheet.space!, keep) : undefined}
          onClose={() => setSheet(null)}
        />
      )}

      {sending && <SendToPc files={sending} stream={stream} onClose={() => setSending(null)} />}
    </div>
  );
}
