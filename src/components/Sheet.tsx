import type { ReactNode } from 'react';

/** 아래에서 올라오는 시트. 바깥(어두운 곳)을 누르면 닫힌다. */
export function Sheet({ label, onClose, className, children }: { label: string; onClose: () => void; className?: string; children: ReactNode }) {
  return (
    <div className="sheet-back" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={className ? `sheet ${className}` : 'sheet'}>{children}</div>
    </div>
  );
}

/** 파일 이름으로 못 쓰는 글자를 뺀다 */
export const cleanName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.pdf$/i, '');
