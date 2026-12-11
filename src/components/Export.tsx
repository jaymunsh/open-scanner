// 내보내기 선택(형식·화질·용지)과 공유·기기에 저장·PC로 보내기. 문서 시트(한 개)와 보관함 여러 개 고르기에서 같이 쓴다.
// iOS는 파일을 만드는 동안 '사용자 동작' 권한이 끝날 수 있어서, 고르는 즉시 미리 만들어 두고 버튼은 준비된 뒤에 누르게 한다.
import { useEffect, useState } from 'react';
import { estimate, exportBlobs, loadExportOpts, nameBlobs, QUALITIES, type ExportOpts, type Quality } from '../export';
import { listPages, type Doc, type Page } from '../store';
import { canShareFiles, downloadFiles, shareFiles, timestampName } from '../utils/share';
import { Icon } from './icons';
import { Sheet } from './Sheet';

export const fmtSize = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)}GB` : `${(bytes / 1e6).toFixed(1)}MB`);

/** 쪽 사진을 갖고 있어 다시 고칠 수 있는(= 화질·형식을 고를 수 있는) 문서인가. 예전 버전에서 만든 PDF는 PDF만 있다. */
export const editable = (d: Doc) => !!d.pageIds?.length;

/** 처음 고른 값: 설정의 기본값, 화질은 작업 공간에 정해 둔 것이 먼저 */
export function useExportOpts(spaceQuality?: Quality) {
  return useState<ExportOpts>(() => {
    const o = loadExportOpts();
    return spaceQuality ? { ...o, quality: spaceQuality } : o;
  });
}

type Item = { doc: Doc; name: string };
type Props = {
  items: Item[];
  opts: ExportOpts;
  setOpts: (o: ExportOpts) => void;
  onPc: (files: File[]) => void;
};

export function ExportPanel({ items, opts, setOpts, onPc }: Props) {
  const choose = items.every((i) => editable(i.doc));
  const [pages, setPages] = useState<Page[][] | null>(null);
  const [est, setEst] = useState<Record<Quality, number> | null>(null);
  const [blobs, setBlobs] = useState<{ key: string; list: Blob[][] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const ids = items.map((i) => i.doc.id + ':' + (i.doc.updatedAt ?? 0)).join();
  const o: ExportOpts = choose ? opts : { format: 'pdf', quality: 'high', paper: 'fit' };
  const key = `${ids}|${o.format}|${o.quality}|${o.paper}`;

  useEffect(() => {
    setPages(null);
    if (choose) Promise.all(items.map((i) => listPages(i.doc))).then(setPages, () => setError('쪽 사진을 불러오지 못했습니다.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  useEffect(() => {
    setEst(null);
    if (pages) estimate(pages.flat(), o.format).then(setEst, () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, o.format]);

  // 고른 대로 미리 만든다. 기본(PDF·고화질·사진 비율)은 보관함에 있는 PDF를 그대로 쓴다.
  useEffect(() => {
    let stop = false;
    const fast = o.format === 'pdf' && o.quality === 'high' && o.paper === 'fit' && items.every((i) => i.doc.blob); // 고른 사진만 내보낼 때는 PDF가 아직 없다
    if (!fast && !pages) return;
    (async () => {
      const list: Blob[][] = [];
      for (const [i, it] of items.entries()) list.push(fast ? [it.doc.blob] : await exportBlobs(pages![i], o));
      if (!stop) setBlobs({ key, list });
    })().catch(() => { if (!stop) setError('파일을 만들지 못했습니다.'); });
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, pages]);

  const ready = blobs?.key === key;
  const files = ready ? items.flatMap((it, i) => nameBlobs(it.name, blobs.list[i], o.format)) : null;
  const total = files?.reduce((n, f) => n + f.size, 0) ?? 0;
  const probe = [new File([], o.format === 'pdf' ? 'a.pdf' : 'a.jpg', { type: o.format === 'pdf' ? 'application/pdf' : 'image/jpeg' })];
  const zipName = items.length === 1 ? `${items[0].name}.zip` : timestampName('zip', `문서 ${items.length}개`);
  const set = (p: Partial<ExportOpts>) => { setError(null); setNote(null); setOpts({ ...opts, ...p }); };

  async function share() {
    if (!files) return;
    setError(null); setNote(null);
    const r = await shareFiles(files);
    if (r !== 'failed') return;
    // 공유가 막히면(파일이 많거나 크거나 권한이 끝남) 기기에 저장으로 대신한다
    await downloadFiles(files, zipName);
    setNote(files.length > 1 ? '공유하지 못해 ZIP으로 기기에 저장했어요' : '공유하지 못해 기기에 저장했어요');
  }

  return (
    <>
      {choose && (
        <div className="export-opts">
          <div className="field">
            <span id="ex-format">형식</span>
            <div className="segment" role="radiogroup" aria-labelledby="ex-format">
              <button role="radio" aria-checked={o.format === 'pdf'} onClick={() => set({ format: 'pdf' })}>PDF</button>
              <button role="radio" aria-checked={o.format === 'jpg'} onClick={() => set({ format: 'jpg' })}>사진(JPEG)</button>
            </div>
          </div>
          <div className="field">
            <span id="ex-quality">화질 · 예상 용량</span>
            <div className="chips qual" role="radiogroup" aria-labelledby="ex-quality">
              {QUALITIES.map((q) => (
                <button key={q.id} role="radio" aria-checked={o.quality === q.id} aria-label={q.label} onClick={() => set({ quality: q.id })}>
                  {q.label}<small>{est ? `약 ${fmtSize(est[q.id])}` : '재는 중…'}</small>
                </button>
              ))}
            </div>
          </div>
          {o.format === 'pdf' && (
            <div className="field">
              <span id="ex-paper">용지</span>
              <div className="segment" role="radiogroup" aria-labelledby="ex-paper">
                <button role="radio" aria-checked={o.paper === 'fit'} onClick={() => set({ paper: 'fit' })}>사진 비율 그대로</button>
                <button role="radio" aria-checked={o.paper === 'a4'} onClick={() => set({ paper: 'a4' })}>A4에 맞춤</button>
              </div>
            </div>
          )}
        </div>
      )}
      <p className="sheet-note" aria-live="polite">
        {files
          ? `${o.format === 'pdf' ? 'PDF' : '사진'} ${files.length}개 · ${fmtSize(total)}${o.format === 'jpg' ? ' · 공유 → ‘이미지 저장’이면 사진 앱에 들어가요' : ''}`
          : '파일 준비 중…'}
      </p>
      <div className="export-actions">
        {canShareFiles(files ?? probe) && (
          <button className="export-btn" disabled={!files} onClick={share}><Icon name="share" />공유</button>
        )}
        <button className="export-btn" disabled={!files} onClick={() => files && downloadFiles(files, zipName)}>
          <Icon name="download" />{files && files.length > 1 ? '기기에 저장(ZIP)' : '기기에 저장'}
        </button>
        <button className="export-btn" disabled={!files} onClick={() => files && onPc(files)}><Icon name="pc" />PC로 보내기</button>
      </div>
      {note && <p className="ok" role="status">{note}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

/** 보관함에서 여러 개 골라 내보내기 */
export function ExportSheet({ docs, title, spaceQuality, onPc, onClose }: { docs: Doc[]; title?: string; spaceQuality?: Quality; onPc: (files: File[]) => void; onClose: () => void }) {
  const [opts, setOpts] = useExportOpts(spaceQuality);
  return (
    <Sheet label="내보내기" onClose={onClose} className="export">
      <h2>{title ?? `고른 ${docs.length}개 내보내기`}</h2>
      {!docs.every(editable) && <p className="sheet-note">예전 버전에서 만든 PDF가 섞여 있어 PDF 그대로 내보내요.</p>}
      <ExportPanel items={docs.map((doc) => ({ doc, name: doc.name }))} opts={opts} setOpts={setOpts} onPc={onPc} />
      <button className="sheet-btn plain" onClick={onClose}>닫기</button>
    </Sheet>
  );
}
