// PC 받기 페이지(/receive): QR과 6자리 코드를 띄우고, 폰이 WebRTC로 보낸 PDF·JPEG·ZIP(사진 묶음·보관함 백업)을 받아 저장한다.
// 코드는 이 페이지를 열 때마다 새로 생기고, 페이지를 닫으면 연결도 끝난다.
import { useEffect, useRef, useState } from 'react';
import type { DataConnection, Peer } from 'peerjs';
import { ALLOWED, hasMagic, loadPeer, MAX_BYTES, newCode, PEER_OPTIONS, PEER_PREFIX, qrText, reason, safeName, type Header, type Msg } from './transfer';
import { downloadFile } from './utils/share';

type Item = { name: string; size: number; at: number; where: string };
type Incoming = { hdr: Header; parts: ArrayBuffer[]; got: number; head: Uint8Array; rejected?: boolean };
type DirPicker = { showDirectoryPicker?: (o: { mode: 'readwrite'; id?: string }) => Promise<FileSystemDirectoryHandle> };

/** 고른 폴더에 저장. 같은 이름이 있으면 "이름 (2).pdf" */
async function saveToDir(dir: FileSystemDirectoryHandle, name: string, blob: Blob): Promise<string> {
  const dot = name.lastIndexOf('.');
  let n = name;
  for (let i = 2; ; i++) {
    try { await dir.getFileHandle(n); n = `${name.slice(0, dot)} (${i})${name.slice(dot)}`; } catch { break; }
  }
  const w = await (await dir.getFileHandle(n, { create: true })).createWritable();
  await w.write(blob);
  await w.close();
  return n;
}

const fmt = (b: number) => (b / 1e6).toFixed(1) + 'MB';

/** 폰·태블릿에서 열었나. 터치스크린 노트북은 마우스(fine pointer)도 있어 PC로 본다. */
export const isMobile = () =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
  (matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches);

const PC_ONLY = <>이 페이지는 <b>PC에서</b> 여세요. 폰에서는 앱의 <b>보관함 → PC로 보내기</b>를 쓰면 됩니다.</>;

// 폰에서 열면 QR 대신 안내부터 보인다 (폰으로 /receive를 열어 QR만 보고 헤매는 일이 있었다)
export default function Receive() {
  const [pc, setPc] = useState(() => !isMobile());
  if (pc) return <Receiver />;
  return (
    <div className="receive">
      <h1>Open Scanner 받기</h1>
      <p className="receive-mobile" role="alert">{PC_ONLY}</p>
      <ol>
        <li>PC 브라우저에서 <b>{location.host}/receive</b>를 엽니다</li>
        <li>이 폰의 Open Scanner에서 <b>보관함</b>을 열고 보낼 스캔을 고른 뒤 <b>PC로 보내기</b></li>
        <li>PC 화면의 QR을 비추거나 숫자 6자리를 입력합니다</li>
      </ol>
      <p className="receive-actions">
        <a className="receive-primary" href="/">Open Scanner 앱 열기</a>
        <button onClick={() => setPc(true)}>그래도 이 기기에서 받기</button>
      </p>
    </div>
  );
}

function Receiver() {
  const [code, setCode] = useState<string | null>(null);
  const [qr, setQr] = useState('');
  const [status, setStatus] = useState('연결 준비 중…');
  const [error, setError] = useState<string | null>(null);
  const [phones, setPhones] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [progress, setProgress] = useState<{ name: string; got: number; size: number } | null>(null);
  const [dirName, setDirName] = useState<string | null>(null);
  const dirRef = useRef<FileSystemDirectoryHandle | null>(null);
  const canPick = typeof (window as DirPicker).showDirectoryPicker === 'function';

  useEffect(() => {
    document.title = 'Open Scanner 받기';
    document.documentElement.style.background = ''; // index.html의 검은 바탕 대신 받기 페이지 바탕
    let peer: Peer | null = null;
    let dead = false;

    async function save(hdr: Header, blob: Blob): Promise<string> {
      const name = safeName(hdr.name, ALLOWED[hdr.type].ext);
      if (dirRef.current) {
        const n = await saveToDir(dirRef.current, name, blob);
        setItems((xs) => [{ name: n, size: blob.size, at: Date.now(), where: `${dirRef.current!.name || '고른'} 폴더` }, ...xs]);
        return n;
      }
      downloadFile(new File([blob], name, { type: hdr.type }));
      setItems((xs) => [{ name, size: blob.size, at: Date.now(), where: '다운로드' }, ...xs]);
      return name;
    }

    function serve(conn: DataConnection) {
      let cur: Incoming | null = null;
      const reply = (m: Msg) => conn.open && conn.send(JSON.stringify(m));
      const reject = (why: string) => {
        if (cur && !cur.rejected) { reply({ t: 'error', id: cur.hdr.id, reason: why }); cur.rejected = true; cur.parts = []; }
        setProgress(null);
      };
      conn.on('open', () => setPhones((n) => n + 1));
      conn.on('close', () => { setPhones((n) => Math.max(0, n - 1)); setProgress(null); });
      conn.on('data', async (d) => {
        if (typeof d === 'string') {
          let m: Msg;
          try { m = JSON.parse(d); } catch { return; }
          if (m.t === 'file') {
            cur = { hdr: m, parts: [], got: 0, head: new Uint8Array(0) };
            if (!ALLOWED[m.type]) return reject('PDF·JPEG·ZIP만 받습니다');
            if (!(m.size > 0) || m.size > MAX_BYTES) return reject(`파일 크기가 허용 범위를 벗어났습니다 (${fmt(MAX_BYTES)}까지)`);
            setProgress({ name: m.name, got: 0, size: m.size });
          } else if (m.t === 'end' && cur?.hdr.id === m.id) {
            const c = cur;
            cur = null;
            if (c.rejected) return;
            if (c.got !== c.hdr.size) { cur = c; return reject('파일이 중간에 잘렸습니다'); }
            if (!hasMagic(c.head, c.hdr.type)) { cur = c; return reject('파일 내용이 PDF·JPEG·ZIP이 아닙니다'); }
            setProgress(null);
            try {
              reply({ t: 'saved', id: c.hdr.id, name: await save(c.hdr, new Blob(c.parts, { type: c.hdr.type })) });
            } catch {
              reply({ t: 'error', id: c.hdr.id, reason: 'PC에서 저장하지 못했습니다' });
            }
          }
          return;
        }
        if (!cur || cur.rejected || !(d instanceof ArrayBuffer)) return;
        cur.got += d.byteLength;
        if (cur.got > cur.hdr.size) return reject('알린 크기보다 큰 파일입니다');
        if (cur.head.length < 8) cur.head = new Uint8Array([...cur.head, ...new Uint8Array(d, 0, Math.min(8, d.byteLength))]);
        cur.parts.push(d);
        setProgress({ name: cur.hdr.name, got: cur.got, size: cur.hdr.size });
      });
    }

    async function start() {
      const Peer = await loadPeer();
      for (let tries = 0; tries < 3 && !dead; tries++) {
        const c = newCode();
        const p = new Peer(PEER_PREFIX + c, PEER_OPTIONS);
        let fatal = false;
        const ok = await new Promise<boolean>((resolve) => {
          p.once('open', () => resolve(true));
          p.once('error', (e) => {
            if (e.type === 'unavailable-id') return resolve(false); // 코드가 겹치면 새로
            fatal = true;
            setError(reason(e));
            resolve(false);
          });
        });
        if (dead) { p.destroy(); return; }
        if (!ok) { p.destroy(); if (fatal) return; continue; }
        peer = p;
        setCode(c);
        setError(null);
        setStatus('폰을 기다리는 중');
        const QR = await import('qrcode');
        setQr(await QR.toString(qrText(c), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
        p.on('connection', serve);
        // 중개 서버와 끊겨도 이미 연결된 폰은 그대로. 새 폰을 받으려면 다시 붙는다.
        p.on('disconnected', () => { if (!dead) setTimeout(() => !dead && !p.destroyed && p.reconnect(), 2000); });
        p.on('error', (e) => { if (e.type !== 'peer-unavailable') setError(reason(e)); });
        return;
      }
    }
    start().catch((e) => setError(reason(e)));
    // 페이지를 닫을 때 연결을 바로 끊어 폰이 곧장 알게 한다
    const bye = () => peer?.destroy();
    window.addEventListener('pagehide', bye);
    return () => { dead = true; window.removeEventListener('pagehide', bye); peer?.destroy(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function pickDir() {
    try {
      const d = await (window as DirPicker).showDirectoryPicker!({ mode: 'readwrite', id: 'open-scanner' });
      dirRef.current = d;
      setDirName(d.name);
    } catch { /* 취소 */ }
  }

  return (
    <div className="receive">
      <h1>Open Scanner 받기</h1>
      <div className="receive-grid">
        <div className="receive-qr" aria-label="연결 QR 코드">
          {qr ? <div dangerouslySetInnerHTML={{ __html: qr }} /> : <p>{error ? '연결하지 못했습니다' : '준비 중…'}</p>}
        </div>
        <div>
          <ol>
            <li>폰의 Open Scanner에서 <b>보관함 → PC로 보내기</b> (PDF 저장 직후에도 보낼 수 있어요)</li>
            <li>왼쪽 QR을 비추거나 아래 숫자를 입력하세요</li>
          </ol>
          <p className="receive-code" aria-label="연결 코드">{code ? `${code.slice(0, 3)} ${code.slice(3)}` : '··· ···'}</p>
          <p className="receive-status" role="status">
            {error ?? (phones ? `폰 ${phones}대 연결됨` : status)}
          </p>
          {progress && (
            <div className="receive-progress">
              <span>{progress.name} 받는 중 · {Math.floor((progress.got / progress.size) * 100)}%</span>
              <progress max={progress.size} value={progress.got} />
            </div>
          )}
          <div className="receive-dir">
            {canPick ? (
              <>
                <button onClick={pickDir}>{dirName !== null ? '저장 폴더 바꾸기' : '저장 폴더 고르기'}</button>
                <span>{dirName !== null ? `${dirName || '고른'} 폴더에 바로 저장합니다` : '고르지 않으면 다운로드 폴더로 받습니다'}</span>
              </>
            ) : <span>받은 파일은 다운로드 폴더에 저장됩니다</span>}
          </div>
          <p className="receive-note">{PC_ONLY} 이 페이지가 열려 있는 동안은 연결한 폰에서 몇 번이든 보낼 수 있습니다.</p>
          <p className="receive-note">이 페이지를 닫으면 연결이 끝나고, 다시 열면 새 코드가 생깁니다. 코드는 남에게 알려 주지 마세요.</p>
        </div>
      </div>
      <h2>받은 파일</h2>
      <ul className="receive-list" aria-label="받은 파일">
        {items.length === 0 && <li className="muted">아직 없습니다</li>}
        {items.map((f, i) => (
          <li key={i}><span>{f.name}</span><span className="muted">{fmt(f.size)} · {f.where} · {new Date(f.at).toLocaleTimeString()}</span></li>
        ))}
      </ul>
    </div>
  );
}
