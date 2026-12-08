// 설정 → 보관함 백업 만들기 / 백업에서 가져오기
import { useEffect, useRef, useState } from 'react';
import { BackupError, backupSize, makeBackup, openBackup, restoreBackup, type Backup } from '../backup';
import { canShareFiles, downloadFile, shareFiles } from '../utils/share';
import { fmtSize } from './Export';
import { Icon } from './icons';
import { SendToPc } from './SendToPc';
import { Sheet } from './Sheet';

type Size = Awaited<ReturnType<typeof backupSize>>;

export function BackupSheet({ stream, onClose }: { stream: MediaStream | null; onClose: () => void }) {
  const [size, setSize] = useState<Size | null>(null);
  const [originals, setOriginals] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [pc, setPc] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { backupSize().then(setSize, () => setError('보관함을 읽지 못했습니다.')); }, []);

  async function make() {
    setBusy(true); setError(null); setNote(null);
    try { setFile(await makeBackup(originals)); } catch { setError('백업을 만들지 못했습니다. 기기 공간이 모자란지 확인해 주세요.'); } finally { setBusy(false); }
  }

  async function share() {
    if (!file) return;
    if ((await shareFiles([file])) === 'failed') { downloadFile(file); setNote('공유하지 못해 기기에 저장했어요'); }
  }

  if (pc && file) return <SendToPc files={[file]} stream={stream} onClose={() => setPc(false)} />;

  return (
    <Sheet label="보관함 백업" onClose={onClose} className="export">
      <h2>보관함 백업</h2>
      <p>작업 공간{size ? ` ${size.spaces}개` : ''} · 문서{size ? ` ${size.docs}개` : ''} · 쪽 사진 · 설정을 파일 하나로 묶어요. 다른 기기나 다른 주소의 앱에서 가져올 수 있어요.</p>
      {!file ? (
        <>
          <div className="field">
            <span id="bk-orig">원본 사진 (모서리·필터를 다시 맞출 때만 써요)</span>
            <div className="chips qual two" role="radiogroup" aria-labelledby="bk-orig">
              <button role="radio" aria-checked={originals} aria-label="원본 포함" onClick={() => setOriginals(true)}>
                원본 포함<small>{size ? `약 ${fmtSize(size.base + size.originals)}` : '재는 중…'}</small>
              </button>
              <button role="radio" aria-checked={!originals} aria-label="원본 빼기" onClick={() => setOriginals(false)}>
                원본 빼기<small>{size ? `약 ${fmtSize(size.base)}` : '재는 중…'}</small>
              </button>
            </div>
          </div>
          <button className="sheet-btn primary center" disabled={busy || !size?.docs} onClick={make}>
            {busy ? '만드는 중…' : size && !size.docs ? '저장한 문서가 없어요' : '백업 만들기'}
          </button>
        </>
      ) : (
        <>
          <p className="sheet-note" role="status">{file.name} · {fmtSize(file.size)}</p>
          <div className="export-actions">
            {canShareFiles([file]) && <button className="export-btn" onClick={share}><Icon name="share" />공유</button>}
            <button className="export-btn" onClick={() => downloadFile(file)}><Icon name="download" />기기에 저장</button>
            <button className="export-btn" onClick={() => setPc(true)}><Icon name="pc" />PC로 보내기</button>
          </div>
          <p className="sheet-note">iPhone은 공유 → &lsquo;파일에 저장&rsquo;으로 파일 앱에 두세요.</p>
        </>
      )}
      {note && <p className="ok" role="status">{note}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="sheet-btn plain" onClick={onClose}>닫기</button>
    </Sheet>
  );
}

const fmtDay = (t: number) => { const d = new Date(t); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`; };

export function RestoreSheet({ docCount, onClose }: { docCount: number; onClose: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [backup, setBackup] = useState<Backup | null>(null);
  const [mode, setMode] = useState<'merge' | 'replace'>('merge');
  const [dup, setDup] = useState<'skip' | 'copy'>('skip');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(f: File | undefined) {
    if (fileRef.current) fileRef.current.value = '';
    if (!f) return;
    setError(null); setBackup(null);
    try { setBackup(await openBackup(f)); } catch (e) { setError(e instanceof BackupError ? e.message : '백업 파일을 읽지 못했습니다.'); }
  }

  async function go() {
    if (!backup) return;
    setBusy(true); setError(null);
    try {
      const r = await restoreBackup(backup, mode === 'replace' ? 'replace' : dup);
      setDone(`문서 ${r.added}개를 가져왔어요${r.skipped ? ` · 이미 있는 ${r.skipped}개는 건너뜀` : ''}${r.broken ? ` · 깨진 ${r.broken}개는 뺌` : ''}`);
    } catch {
      setError('가져오지 못했습니다. 기기 공간이 모자란지 확인해 주세요.');
    } finally { setBusy(false); setAsking(false); }
  }

  if (done) {
    return (
      <Sheet label="백업에서 가져오기" onClose={() => location.reload()}>
        <h2>가져왔어요</h2>
        <p className="ok" role="status">{done}</p>
        <button className="sheet-btn primary center" onClick={() => location.reload()}>확인</button>
      </Sheet>
    );
  }

  if (asking && backup) {
    return (
      <Sheet label="보관함 바꾸기" onClose={() => setAsking(false)}>
        <h2>지금 보관함을 백업으로 바꿀까요?</h2>
        <p>지금 있는 문서 {docCount}개와 작업 공간이 지워지고, 백업의 문서 {backup.manifest.docs.length}개와 설정으로 바뀌어요. 되돌릴 수 없어요. 아직 저장하지 않은 찍는 중인 쪽은 남아요.</p>
        <button className="sheet-btn danger center" disabled={busy} onClick={go}>{busy ? '바꾸는 중…' : '전부 바꾸기'}</button>
        <button className="sheet-btn plain" onClick={() => setAsking(false)}>취소</button>
      </Sheet>
    );
  }

  const m = backup?.manifest;
  return (
    <Sheet label="백업에서 가져오기" onClose={onClose}>
      <h2>백업에서 가져오기</h2>
      {!m ? (
        <>
          <p>Open Scanner에서 만든 백업 파일(open-scanner-backup-….zip)을 파일 앱에서 골라 주세요.</p>
          <button className="sheet-btn primary center" onClick={() => fileRef.current?.click()}>백업 파일 고르기</button>
        </>
      ) : (
        <>
          <p role="status">
            {fmtDay(m.createdAt)}에 만든 백업 · 작업 공간 {m.spaces.length}개 · 문서 {m.docs.length}개 · 원본 사진 {m.originals ? '포함' : '없음'}
            {m.origin && m.origin !== location.host && <><br />다른 주소({m.origin})에서 만든 백업이에요.</>}
          </p>
          <div className="field">
            <span id="rs-mode">가져오는 방법</span>
            <div className="segment" role="radiogroup" aria-labelledby="rs-mode">
              <button role="radio" aria-checked={mode === 'merge'} onClick={() => setMode('merge')}>지금 것과 합치기</button>
              <button role="radio" aria-checked={mode === 'replace'} onClick={() => setMode('replace')}>전부 바꾸기</button>
            </div>
          </div>
          {mode === 'merge' && backup.duplicates > 0 && (
            <div className="field">
              <span id="rs-dup">이미 있는 문서 {backup.duplicates}개는</span>
              <div className="segment" role="radiogroup" aria-labelledby="rs-dup">
                <button role="radio" aria-checked={dup === 'skip'} onClick={() => setDup('skip')}>건너뛰기</button>
                <button role="radio" aria-checked={dup === 'copy'} onClick={() => setDup('copy')}>사본으로 추가</button>
              </div>
            </div>
          )}
          <button className="sheet-btn primary center" disabled={busy} onClick={() => (mode === 'replace' ? setAsking(true) : go())}>
            {busy ? '가져오는 중…' : '가져오기'}
          </button>
          <button className="sheet-btn plain" onClick={() => fileRef.current?.click()}>다른 파일 고르기</button>
        </>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <input ref={fileRef} type="file" accept=".zip,application/zip" hidden aria-label="백업 파일" onChange={(e) => pick(e.target.files?.[0])} />
      <button className="sheet-btn plain" onClick={onClose}>닫기</button>
    </Sheet>
  );
}
