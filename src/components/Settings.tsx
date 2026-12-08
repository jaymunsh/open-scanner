// 설정: 앱 기본 필터, 저장 공간(쓴 용량 보기, 촬영 원본 지워 비우기).
import { useEffect, useState } from 'react';
import { FILTERS, type Filter } from '../scan/enhance';
import { listDocs, stripOriginals, usage, type Usage } from '../store';
import { fmtSize } from './DocSheet';
import { Sheet } from './Sheet';

type Props = { filter: Filter; onFilter: (f: Filter) => void; onClose: () => void };

export function Settings({ filter, onFilter, onClose }: Props) {
  const [used, setUsed] = useState<Usage | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const measure = () => usage().then(setUsed, () => setNote('쓴 용량을 재지 못했습니다.'));
  useEffect(() => { measure(); }, []);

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
      <section className="storage" aria-label="저장 공간">
        <h3>저장 공간</h3>
        {used ? (
          <>
            <p className="storage-total"><b>{fmtSize(used.bytes)}</b> 쓰는 중</p>
            <p>문서 {used.docs}개 · 쪽 {used.pages}장 · 그중 저장한 문서의 원본 사진 {fmtSize(used.originals)}</p>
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
      <button className="sheet-btn plain" onClick={onClose}>닫기</button>
    </Sheet>
  );
}
