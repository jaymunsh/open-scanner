// 작업 공간: 고르기 시트(촬영 화면의 '어디에 저장할까', 보관함의 '옮기기')와 만들기·설정 시트.
import { useState } from 'react';
import { QUALITIES, qualityLabel } from '../export';
import { FILTERS } from '../scan/enhance';
import { DEFAULT_SPACE, SPACE_COLORS, type Space } from '../store';
import { Icon } from './icons';
import { cleanName, Sheet } from './Sheet';

/** 새 문서 이름 앞말: 정해 둔 앞말 → 공간 이름 → scan */
export const spacePrefix = (s: Space) => cleanName(s.prefix ?? '') || (s.id === DEFAULT_SPACE ? 'scan' : cleanName(s.name)) || 'scan';

/** 이 공간에서 찍을 때 기본값을 한 줄로: "흑백 · 책 · 작게" */
export function spaceDefaults(s: Space) {
  const f = FILTERS.find((x) => x.id === s.filter)?.label;
  return [f, s.book === undefined ? null : s.book ? '책' : '문서', qualityLabel(s.quality)].filter(Boolean).join(' · ');
}

export function SpaceMark({ color, icon = 'folder' }: { color: string; icon?: 'folder' | 'plus' }) {
  return <span className="space-mark" style={{ ['--c' as string]: color }} aria-hidden="true"><Icon name={icon} size={22} /></span>;
}

type PickerProps = {
  title: string;
  spaces: Space[];
  counts: Record<string, number>; // 공간별 문서 수
  current?: string; // 지금 고른 공간 (체크 표시)
  hide?: string; // 목록에서 뺄 공간 (옮기기: 지금 있는 곳)
  onPick: (s: Space) => void;
  onNew?: () => void;
  onClose: () => void;
  note?: string; // 제목 아래 한마디
};

export function SpacePicker({ title, spaces, counts, current, hide, onPick, onNew, onClose, note }: PickerProps) {
  return (
    <Sheet label={title} onClose={onClose}>
      <h2>{title}</h2>
      {note && <p>{note}</p>}
      <ul className="space-list" role="list">
        {spaces.filter((s) => s.id !== hide).map((s) => (
          <li key={s.id}>
            <button className="space-row" aria-current={s.id === current || undefined} onClick={() => onPick(s)}>
              <SpaceMark color={s.color} />
              <span className="space-text"><b>{s.name}</b><small>{['문서 ' + (counts[s.id] ?? 0) + '개', spaceDefaults(s)].filter(Boolean).join(' · ')}</small></span>
              {s.id === current && <Icon name="check" size={22} />}
            </button>
          </li>
        ))}
        {onNew && (
          <li>
            <button className="space-row" onClick={onNew}>
              <SpaceMark color="var(--muted)" icon="plus" />
              <span className="space-text"><b>새 작업 공간</b><small>영수증, 계약서, 공부 자료처럼 나눠 담아요</small></span>
            </button>
          </li>
        )}
      </ul>
      <button className="sheet-btn plain" onClick={onClose}>닫기</button>
    </Sheet>
  );
}

type EditorProps = {
  space: Space | null; // null이면 새로 만들기
  taken: string[]; // 이미 있는 다른 공간 이름
  docCount?: number;
  onSave: (s: Space) => Promise<void> | void;
  /** keep: 안의 문서를 '기본' 공간으로 옮기고 공간만 지운다 */
  onDelete?: (keep: boolean) => Promise<void> | void;
  onClose: () => void;
};

export function SpaceEditor({ space, taken, docCount = 0, onSave, onDelete, onClose }: EditorProps) {
  const [name, setName] = useState(space?.name ?? '');
  const [color, setColor] = useState(space?.color ?? SPACE_COLORS[(taken.length) % SPACE_COLORS.length]);
  const [filter, setFilter] = useState(space?.filter);
  const [book, setBook] = useState(space?.book);
  const [prefix, setPrefix] = useState(space?.prefix ?? '');
  const [quality, setQuality] = useState(space?.quality);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const clean = name.replace(/\s+/g, ' ').trim();
  const dup = taken.includes(clean);
  const draft: Space = {
    id: space?.id ?? crypto.randomUUID(), createdAt: space?.createdAt ?? Date.now(),
    name: clean, color, filter, book, prefix: cleanName(prefix) || undefined, quality,
  };

  const act = async (fn: () => Promise<void> | void) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };

  if (deleting && space && onDelete) {
    return (
      <Sheet label="작업 공간 지우기" onClose={onClose}>
        <h2>&lsquo;{space.name}&rsquo; 공간을 지울까요?</h2>
        {docCount > 0 ? (
          <>
            <p>안에 문서가 {docCount}개 있어요. 문서를 어떻게 할지 골라 주세요.</p>
            <button className="sheet-btn primary" disabled={busy} onClick={() => act(() => onDelete(true))}>
              문서는 &lsquo;기본&rsquo; 공간으로 옮기기<small>공간만 지우고 문서 {docCount}개는 남겨요</small>
            </button>
            <button className="sheet-btn danger" disabled={busy} onClick={() => act(() => onDelete(false))}>
              문서 {docCount}개까지 모두 지우기<small>되돌릴 수 없어요</small>
            </button>
          </>
        ) : (
          <>
            <p>안에 문서가 없는 빈 공간이에요.</p>
            <button className="sheet-btn danger" disabled={busy} onClick={() => act(() => onDelete(true))}>공간 지우기</button>
          </>
        )}
        <button className="sheet-btn plain" onClick={() => setDeleting(false)}>취소</button>
      </Sheet>
    );
  }

  return (
    <Sheet label={space ? '작업 공간 설정' : '새 작업 공간'} onClose={onClose}>
      <h2>{space ? '작업 공간 설정' : '새 작업 공간'}</h2>
      <form className="form" onSubmit={(e) => { e.preventDefault(); if (clean && !dup) act(() => onSave(draft)); }}>
        <label className="name-field">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} placeholder="이름 (예: 영수증)" aria-label="공간 이름" enterKeyHint="done" autoFocus={!space} />
        </label>
        {dup && <p className="error" role="alert">같은 이름의 공간이 이미 있어요.</p>}
        <div className="swatches" role="radiogroup" aria-label="색">
          {SPACE_COLORS.map((c, i) => (
            <button type="button" key={c} role="radio" aria-checked={c === color} aria-label={`색 ${i + 1}`} style={{ ['--c' as string]: c }} onClick={() => setColor(c)} />
          ))}
        </div>
        <details className="defaults" open={!!space}>
          <summary>이 공간에서 찍을 때 기본값<Icon name="down" size={18} /></summary>
          <div className="field">
            <span id="sp-filter">필터</span>
            <div className="chips wrap" role="radiogroup" aria-labelledby="sp-filter">
              <button type="button" role="radio" aria-checked={!filter} onClick={() => setFilter(undefined)}>앱 기본</button>
              {FILTERS.map((f) => (
                <button type="button" key={f.id} role="radio" aria-checked={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <span id="sp-mode">촬영 모드</span>
            <div className="chips wrap" role="radiogroup" aria-labelledby="sp-mode">
              <button type="button" role="radio" aria-checked={book === undefined} onClick={() => setBook(undefined)}>그대로</button>
              <button type="button" role="radio" aria-checked={book === false} onClick={() => setBook(false)}>문서</button>
              <button type="button" role="radio" aria-checked={book === true} onClick={() => setBook(true)}>책</button>
            </div>
          </div>
          <div className="field">
            <span id="sp-quality">내보내기 화질</span>
            <div className="chips wrap" role="radiogroup" aria-labelledby="sp-quality">
              <button type="button" role="radio" aria-checked={!quality} onClick={() => setQuality(undefined)}>앱 기본</button>
              {QUALITIES.map((q) => (
                <button type="button" key={q.id} role="radio" aria-checked={quality === q.id} onClick={() => setQuality(q.id)}>{q.label}</button>
              ))}
            </div>
          </div>
          <label className="field">
            <span>파일 이름 앞말</span>
            <span className="name-field small">
              <input value={prefix} onChange={(e) => setPrefix(e.target.value)} maxLength={24} placeholder={spacePrefix({ ...draft, prefix: undefined })} aria-label="파일 이름 앞말" enterKeyHint="done" />
              <span className="ext" aria-hidden="true">-날짜-시간.pdf</span>
            </span>
          </label>
        </details>
        <button className="sheet-btn primary center" type="submit" disabled={!clean || dup || busy}>{space ? '저장' : '만들기'}</button>
      </form>
      {space && onDelete && <button className="sheet-btn danger center" onClick={() => setDeleting(true)}>이 공간 지우기</button>}
      <button className="sheet-btn plain" onClick={onClose}>취소</button>
    </Sheet>
  );
}
