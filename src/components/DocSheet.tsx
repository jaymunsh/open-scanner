// 문서 한 개의 시트: 이름 바꾸기, 공유·기기에 저장·PC로 보내기. PDF를 만든 직후와 보관함에서 같이 쓴다.
import { useState, type ReactNode } from 'react';
import type { Doc } from '../store';
import { canShareFile, downloadFile, shareFile } from '../utils/share';
import { Icon } from './icons';
import { SendToPc } from './SendToPc';
import { cleanName, Sheet } from './Sheet';

export const docFile = (d: Doc) => new File([d.blob], `${d.name}.pdf`, { type: 'application/pdf' });
export const fmtSize = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)}GB` : `${(bytes / 1e6).toFixed(1)}MB`);

type Props = {
  title: string;
  doc: Doc;
  note: ReactNode; // 쪽수·크기 뒤에 붙는 한마디 (어디에 저장했는지 등)
  stream: MediaStream | null;
  /** 이름이 바뀌면 부른다 (저장은 부른 쪽이) */
  onRename: (name: string) => void;
  onClose: () => void;
  children?: ReactNode; // 내보내기 버튼 아래에 놓을 동작들
};

export function DocSheet({ title, doc, note, stream, onRename, onClose, children }: Props) {
  const [name, setName] = useState(doc.name);
  const [sendPc, setSendPc] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 이름 칸에 쓰는 중인 이름으로 바로 내보낸다 (칸을 떠나기 전에 공유를 눌러도)
  const current = cleanName(name) || doc.name;
  const file = docFile({ ...doc, name: current });

  /** 이름 칸을 떠나면 확정 */
  function commit() {
    setName(current);
    if (current !== doc.name) onRename(current);
  }

  if (sendPc) return <SendToPc files={[file]} pagesOf={doc.pageIds?.length ? doc : undefined} stream={stream} onClose={() => setSendPc(false)} />;

  return (
    <Sheet label={title} onClose={() => { commit(); onClose(); }} className="export">
      <h2>{title}</h2>
      <label className="name-field">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          enterKeyHint="done"
          aria-label="PDF 이름"
        />
        <span className="ext" aria-hidden="true">.pdf</span>
      </label>
      <p>{doc.pages}쪽 · {fmtSize(doc.size)} · {note}</p>
      <div className="export-actions">
        {canShareFile(file) && (
          <button className="export-btn" onClick={async () => setError((await shareFile(file)) === 'failed' ? '공유하지 못했습니다. 기기에 저장을 눌러 주세요.' : null)}>
            <Icon name="share" />공유
          </button>
        )}
        <button className="export-btn" onClick={() => downloadFile(file)}><Icon name="download" />기기에 저장</button>
        <button className="export-btn" onClick={() => { commit(); setSendPc(true); }}><Icon name="pc" />PC로 보내기</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {children}
      <button className="sheet-btn plain" onClick={() => { commit(); onClose(); }}>닫기</button>
    </Sheet>
  );
}
