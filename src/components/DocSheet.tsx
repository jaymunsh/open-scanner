// 문서 한 개의 시트: 이름 바꾸기, 공유·기기에 저장·PC로 보내기. PDF를 만든 직후와 보관함에서 같이 쓴다.
import { useState, type ReactNode } from 'react';
import type { Quality } from '../export';
import type { Doc } from '../store';
import { ExportPanel, fmtSize, useExportOpts } from './Export';
import { SendToPc } from './SendToPc';
import { cleanName, Sheet } from './Sheet';

export { fmtSize };

type Props = {
  title: string;
  doc: Doc;
  note: ReactNode; // 쪽수·크기 뒤에 붙는 한마디 (어디에 저장했는지 등)
  stream: MediaStream | null;
  spaceQuality?: Quality; // 작업 공간에 정해 둔 화질
  /** 이름이 바뀌면 부른다 (저장은 부른 쪽이) */
  onRename: (name: string) => void;
  onClose: () => void;
  children?: ReactNode; // 내보내기 버튼 아래에 놓을 동작들
};

export function DocSheet({ title, doc, note, stream, spaceQuality, onRename, onClose, children }: Props) {
  const [name, setName] = useState(doc.name);
  const [pcFiles, setPcFiles] = useState<File[] | null>(null);
  const [opts, setOpts] = useExportOpts(spaceQuality);
  // 이름 칸에 쓰는 중인 이름으로 바로 내보낸다 (칸을 떠나기 전에 공유를 눌러도)
  const current = cleanName(name) || doc.name;
  const jpg = opts.format === 'jpg' && !!doc.pageIds?.length;

  /** 이름 칸을 떠나면 확정 */
  function commit() {
    setName(current);
    if (current !== doc.name) onRename(current);
  }

  if (pcFiles) return <SendToPc files={pcFiles} stream={stream} onClose={() => setPcFiles(null)} />;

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
        <span className="ext" aria-hidden="true">{jpg ? '-01.jpg' : '.pdf'}</span>
      </label>
      <p>{doc.pages}쪽 · {fmtSize(doc.size)} · {note}</p>
      <ExportPanel items={[{ doc, name: current }]} opts={opts} setOpts={setOpts} onPc={(f) => { commit(); setPcFiles(f); }} />
      {children}
      <button className="sheet-btn plain" onClick={() => { commit(); onClose(); }}>닫기</button>
    </Sheet>
  );
}
