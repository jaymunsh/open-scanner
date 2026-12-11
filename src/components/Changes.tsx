// 새로 바뀐 점 시트: 업데이트 뒤 처음 열 때 한 번, 그리고 설정에서 다시 보기.
import { CHANGELOG, type Change } from '../changelog';
import { Sheet } from './Sheet';

export function ChangesSheet({ changes = CHANGELOG, onClose }: { changes?: Change[]; onClose: () => void }) {
  return (
    <Sheet label="새로 바뀐 점" onClose={onClose}>
      <h2>새로 바뀐 점</h2>
      {changes.map((c) => (
        <section key={c.id} className="changes">
          <h3>{c.title}</h3>
          <ul>{c.items.map((t) => <li key={t}>{t}</li>)}</ul>
        </section>
      ))}
      <button className="sheet-btn primary center" onClick={onClose}>확인</button>
    </Sheet>
  );
}
