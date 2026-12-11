// 설정: 앱 기본 필터, 저장 공간(쓴 용량·남은 공간·보관 방식 보기, 촬영 원본 지워 비우기).
import { useEffect, useState } from 'react';
import { loadExportOpts, QUALITIES, saveExportOpts, type ExportOpts } from '../export';
import { FILTERS, type Filter } from '../scan/enhance';
import { device, listDocs, stripOriginals, usage, type Device, type Usage } from '../store';
import { BackupSheet, RestoreSheet } from './Backup';
import { ChangesSheet } from './Changes';
import { ReceiveLink } from './SendToPc';
import { fmtSize } from './DocSheet';
import { Sheet } from './Sheet';

type Props = { filter: Filter; onFilter: (f: Filter) => void; stream: MediaStream | null; onClose: () => void };

export function Settings({ filter, onFilter, stream, onClose }: Props) {
  const [used, setUsed] = useState<Usage | null>(null);
  const [dev, setDev] = useState<Device | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [ex, setEx] = useState(loadExportOpts);
  const [view, setView] = useState<'backup' | 'restore' | 'changes' | null>(null);
  const setExport = (p: Partial<ExportOpts>) => { const n = { ...ex, ...p }; saveExportOpts(n); setEx(n); };

  const measure = () => Promise.all([usage().then(setUsed, () => setNote('쓴 용량을 재지 못했습니다.')), device().then(setDev)]);
  useEffect(() => { measure(); }, []);

  /** 브라우저에 '공간이 모자라도 지우지 말라'고 요청한다. 들어줄지는 브라우저가 정한다(홈 화면에 추가한 앱이면 잘 들어준다). */
  async function keep() {
    const ok = await navigator.storage?.persist?.().catch(() => false);
    setNote(ok ? '이제 브라우저가 스캔을 마음대로 지우지 않아요' : '브라우저가 아직 허락하지 않았어요. 홈 화면에 추가해 쓰면 대개 허락돼요.');
    setDev(await device());
  }

  async function strip() {
    const freed = used?.originals ?? 0;
    setBusy(true);
    try {
      await stripOriginals(await listDocs());
      setNote(`원본 사진을 지워 ${fmtSize(freed)}를 비웠어요`);
    } catch {
      setNote('원본 사진을 지우지 못했습니다.');
    } finally {
      setBusy(false);
      setAsking(false);
      await measure();
    }
  }

  if (view === 'backup') return <BackupSheet stream={stream} onClose={() => { setView(null); measure(); }} />;
  if (view === 'changes') return <ChangesSheet onClose={() => setView(null)} />;
  if (view === 'restore') return <RestoreSheet docCount={used?.docs ?? 0} onClose={() => setView(null)} />;

  if (asking && used) {
    return (
      <Sheet label="원본 사진 지우기" onClose={() => setAsking(false)}>
        <h2>저장한 문서의 원본 사진을 모두 지울까요?</h2>
        <p>{fmtSize(used.originals)}를 비워요. PDF와 보정된 쪽은 그대로 남고, 회전·순서·삭제·쪽 추가도 계속 돼요. 다만 모서리를 처음부터 다시 맞추거나 필터를 바꿀 수는 없게 돼요. 되돌릴 수 없어요.</p>
        <button className="sheet-btn danger center" disabled={busy} onClick={strip}>{busy ? '지우는 중…' : '원본 사진 지우기'}</button>
        <button className="sheet-btn plain" onClick={() => setAsking(false)}>취소</button>
      </Sheet>
    );
  }

  return (
    <Sheet label="설정" onClose={onClose}>
      <h2>설정</h2>
      <p className="sheet-note">기본 필터 · 새로 찍은 페이지에 먼저 적용돼요 (작업 공간에 정해 둔 필터가 있으면 그쪽이 먼저)</p>
      <div className="chips" role="radiogroup" aria-label="기본 필터">
        {FILTERS.map((f) => (
          <button key={f.id} role="radio" aria-checked={filter === f.id} onClick={() => onFilter(f.id)}>{f.label}</button>
        ))}
      </div>
      <section className="storage" aria-label="기본 내보내기">
        <h3>기본 내보내기</h3>
        <p className="sheet-note">내보낼 때 먼저 골라 둘 값이에요. 내보내기 시트에서 그때그때 바꿀 수 있어요 (작업 공간에 정해 둔 화질이 있으면 그쪽이 먼저)</p>
        <div className="segment" role="radiogroup" aria-label="기본 형식">
          <button role="radio" aria-checked={ex.format === 'pdf'} onClick={() => setExport({ format: 'pdf' })}>PDF</button>
          <button role="radio" aria-checked={ex.format === 'jpg'} onClick={() => setExport({ format: 'jpg' })}>사진(JPEG)</button>
        </div>
        <div className="chips" role="radiogroup" aria-label="기본 화질">
          {QUALITIES.map((q) => <button key={q.id} role="radio" aria-checked={ex.quality === q.id} onClick={() => setExport({ quality: q.id })}>{q.label}</button>)}
        </div>
        <div className="segment" role="radiogroup" aria-label="기본 용지">
          <button role="radio" aria-checked={ex.paper === 'fit'} onClick={() => setExport({ paper: 'fit' })}>사진 비율 그대로</button>
          <button role="radio" aria-checked={ex.paper === 'a4'} onClick={() => setExport({ paper: 'a4' })}>A4에 맞춤</button>
        </div>
      </section>
      <section className="storage" aria-label="저장 공간">
        <h3>저장 공간</h3>
        {used ? (
          <>
            <p className="storage-total"><b>{fmtSize(used.bytes)}</b> 쓰는 중</p>
            <p>문서 {used.docs}개 · 쪽 {used.pages}장 · 그중 저장한 문서의 원본 사진 {fmtSize(used.originals)}</p>
            {dev && (
              <dl className="storage-facts">
                <dt>남은 공간</dt>
                <dd>{dev.free === null ? '이 브라우저는 알려 주지 않아요' : <>약 {fmtSize(dev.free)} <small>브라우저가 이 앱에 허락한 한도 기준</small></>}</dd>
                <dt>보관 방식</dt>
                <dd>
                  {dev.persisted === null ? '이 브라우저는 알려 주지 않아요'
                    : dev.persisted ? <>안전하게 보관 중 <small>기기 공간이 모자라도 브라우저가 지우지 않아요</small></>
                      : <>임시 보관 <small>기기 공간이 모자라면 브라우저가 스캔을 지울 수 있어요</small></>}
                </dd>
              </dl>
            )}
            {dev?.persisted === false && <button className="sheet-btn" onClick={keep}>안전하게 보관하기<small>브라우저에 스캔을 지우지 말라고 요청해요</small></button>}
            <button className="sheet-btn" disabled={!used.originals} onClick={() => setAsking(true)}>
              원본 사진 지워 비우기
              <small>{used.originals
                ? '원본은 모서리·필터를 다시 맞출 때만 써요. 문서 하나씩 지우려면 보관함의 문서 ···에서'
                : '지울 원본 사진이 없어요'}</small>
            </button>
          </>
        ) : <p>용량을 재는 중…</p>}
        {note && <p className="ok" role="status">{note}</p>}
      </section>
      <section className="storage" aria-label="PC로 받기">
        <h3>PC로 받기</h3>
        <p className="sheet-note">PC 브라우저에서 이 주소를 여세요. 화면의 QR을 폰으로 비추면 스캔을 PC로 바로 보낼 수 있어요.</p>
        <ReceiveLink />
      </section>
      <section className="storage" aria-label="보관함 백업">
        <h3>보관함 백업</h3>
        <button className="sheet-btn" onClick={() => setView('backup')}>보관함 백업 만들기<small>작업 공간·문서·쪽 사진·설정을 파일 하나로. 기기를 바꾸거나 주소가 바뀔 때 옮겨요</small></button>
        <button className="sheet-btn" onClick={() => setView('restore')}>백업에서 가져오기<small>파일 앱의 백업을 골라 지금 것과 합치거나 전부 바꿔요</small></button>
      </section>
      <button className="sheet-btn" onClick={() => setView('changes')}>새로 바뀐 점<small>버전 {__APP_VERSION__}</small></button>
      <button className="sheet-btn plain" onClick={onClose}>닫기</button>
    </Sheet>
  );
}
