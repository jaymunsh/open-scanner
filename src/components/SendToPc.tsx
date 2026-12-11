// PC로 보내기: PC 받기 페이지(/receive)의 QR을 찍거나 6자리 코드를 넣어 연결하고, 고른 PDF·JPEG를 보낸다.
// 연결은 이번 사용 동안(탭·앱을 닫기 전까지) 기억해, 받기 페이지가 열려 있는 동안 몇 번이든 다시 보낼 수 있다.
import { useEffect, useRef, useState } from 'react';
import type { DataConnection, Peer } from 'peerjs';
import { scan } from '../scan/client';
import { loadPeer, MAX_BYTES, parseCode, PEER_OPTIONS, PEER_PREFIX, peerReady, reason, sendFile } from '../transfer';

const KEY = 'os-pc';
const remember = (code: string | null) => {
  try { if (code) sessionStorage.setItem(KEY, code); else sessionStorage.removeItem(KEY); } catch { /* 이번 화면에서만 */ }
};
const remembered = () => { try { return sessionStorage.getItem(KEY); } catch { return null; } };

// 폰 기본 카메라로 PC의 QR을 찍어 앱이 열렸으면(#pc=123456) 그 코드를 기억해 둔다.
if (location.hash.startsWith('#pc=')) {
  const c = parseCode(location.hash);
  if (c) remember(c);
  history.replaceState(null, '', location.pathname + location.search);
}

let peer: Peer | null = null;
let conn: DataConnection | null = null;

async function connect(code: string): Promise<DataConnection> {
  if (conn?.open && conn.peer === PEER_PREFIX + code) return conn;
  conn?.close();
  const Peer = await loadPeer();
  if (!peer || peer.destroyed || peer.disconnected) {
    peer?.destroy();
    peer = new Peer(PEER_OPTIONS);
  }
  const p = peer;
  await peerReady(p);
  const c = p.connect(PEER_PREFIX + code, { serialization: 'raw', reliable: true });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => done(new Error('PC와 직접 연결이 되지 않습니다. 폰과 PC가 같은 와이파이에 있는지 확인해 주세요. 셀룰러처럼 서로 다른 네트워크에서는 안 될 수 있습니다.')), 20_000);
    const onErr = (e: unknown) => done(e);
    function done(e?: unknown) {
      clearTimeout(t);
      p.off('error', onErr);
      c.off('error', onErr);
      if (e) { c.close(); reject(e); } else resolve();
    }
    p.on('error', onErr);
    c.on('error', onErr);
    c.once('open', () => done());
  });
  conn = c;
  remember(code);
  return c;
}

export const receiveUrl = () => `${location.origin}/receive`;

/** PC 받기 주소: 전체 주소와 복사·공유 단추. 공유로 카톡·에어드롭 등을 거쳐 PC에 주소를 보낸다. */
export function ReceiveLink() {
  const url = receiveUrl();
  const [note, setNote] = useState<string | null>(null);
  async function copy() {
    try { await navigator.clipboard.writeText(url); setNote('주소를 복사했어요'); } catch { setNote('복사하지 못했어요. 주소를 길게 눌러 복사해 주세요.'); }
  }
  async function share() {
    try { await navigator.share({ title: 'Open Scanner PC 받기', url }); } catch { /* 닫음 */ }
  }
  return (
    <div className="receive-link">
      <p className="receive-url" aria-label="PC 받기 주소">{url}</p>
      <div className="receive-btns">
        <button className="text-btn" onClick={copy}>주소 복사</button>
        {'share' in navigator && <button className="text-btn" onClick={share}>주소 공유</button>}
      </div>
      {note && <p className="ok" role="status">{note}</p>}
    </div>
  );
}

/** files: 보낼 파일들 (내보내기에서 고른 형식·화질대로 만든 것, 또는 파일 앱에서 고른 것) */
type Props = { files: File[]; stream: MediaStream | null; onClose: () => void };
type Progress = { index: number; total: number; name: string; sent: number; size: number };

export function SendToPc({ files: chosen, stream, onClose }: Props) {
  const [connected, setConnected] = useState(() => !!conn?.open);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [progress, setProgress] = useState<Progress | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const busy = useRef(false);

  async function tryConnect(code: string) {
    if (busy.current) return;
    busy.current = true;
    setConnecting(true);
    setError(null);
    try {
      await connect(code);
      setConnected(true);
    } catch (e) {
      setError(reason(e));
    } finally {
      busy.current = false;
      setConnecting(false);
    }
  }

  // 이번 사용 중에 연결했던 PC가 있으면 바로 다시 붙는다.
  useEffect(() => {
    const c = remembered();
    if (!conn?.open && c) tryConnect(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // PC가 받기 페이지를 닫으면 알린다
  useEffect(() => {
    const c = conn;
    if (!connected || !c) return;
    const onClose = () => {
      if (conn !== c) return; // '다른 PC에 연결'로 직접 끊은 경우
      conn = null;
      setConnected(false);
      setError('PC와 연결이 끊겼습니다. PC에서 받기 페이지가 열려 있는지 확인해 주세요.');
    };
    c.on('close', onClose);
    return () => { c.off('close', onClose); };
  }, [connected]);

  // 연결 전: 카메라 화면에서 QR을 찾는다 (OpenCV QR 검출, Worker)
  useEffect(() => {
    if (connected || !stream) return;
    const v = videoRef.current!;
    v.srcObject = stream;
    v.play().catch(() => {});
    let stop = false;
    let timer = 0;
    const canvas = document.createElement('canvas');
    async function tick() {
      if (stop) return;
      if (!busy.current && v.readyState >= 2 && v.videoWidth) {
        const k = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight));
        canvas.width = Math.round(v.videoWidth * k);
        canvas.height = Math.round(v.videoHeight * k);
        const g = canvas.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(v, 0, 0, canvas.width, canvas.height);
        const code = parseCode(await scan.qr(g.getImageData(0, 0, canvas.width, canvas.height)).catch(() => ''));
        if (code && !stop) await tryConnect(code);
      }
      if (!stop) timer = window.setTimeout(tick, 250);
    }
    tick();
    return () => { stop = true; clearTimeout(timer); v.srcObject = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, stream]);

  function forget() {
    const c = conn;
    conn = null;
    c?.close();
    remember(null);
    setConnected(false);
    setDone(null);
    setError(null);
  }

  async function send() {
    if (!conn?.open) { setConnected(false); setError('PC와 연결이 끊겼습니다. 다시 연결해 주세요.'); return; }
    busy.current = true;
    setError(null);
    setDone(null);
    try {
      const files = chosen;
      const big = files.find((f) => f.size > MAX_BYTES);
      if (big) throw new Error(`${big.name}이(가) 너무 큽니다 (${MAX_BYTES / 1024 / 1024}MB까지). ${big.type === 'application/zip' ? '원본 사진을 빼고 다시 만들거나 기기에 저장으로 옮겨 주세요.' : '형식을 사진(JPEG)으로 바꾸거나 화질을 낮춰 보내 주세요.'}`);
      for (const [i, f] of files.entries()) {
        setProgress({ index: i, total: files.length, name: f.name, sent: 0, size: f.size });
        await sendFile(conn, f, (sent) => setProgress({ index: i, total: files.length, name: f.name, sent, size: f.size }));
      }
      setDone(files.length > 1 ? `${files.length}개 파일을 보냈습니다` : files[0].type === 'application/pdf' ? 'PDF를 보냈습니다' : '파일을 보냈습니다');
    } catch (e) {
      setError(reason(e));
      if (!conn?.open) setConnected(false);
    } finally {
      busy.current = false;
      setProgress(null);
    }
  }

  const pct = progress ? Math.floor(((progress.sent / Math.max(1, progress.size)) * 100)) : 0;

  return (
    <div className="sheet-back" role="dialog" aria-label="PC로 보내기">
      <div className="sheet">
        <h2>PC로 보내기</h2>
        {!connected ? (
          <>
            <p>PC 브라우저에서 아래 주소를 열고, 화면의 QR을 비추거나 6자리 숫자를 입력하세요.</p>
            <ReceiveLink />
            {stream && <video ref={videoRef} className="qr-view" playsInline muted aria-label="QR 찍는 카메라 화면" />}
            <form className="code-row" onSubmit={(e) => { e.preventDefault(); const c = parseCode(typed); if (c) tryConnect(c); else setError('6자리 숫자를 입력해 주세요.'); }}>
              <input
                inputMode="numeric" autoComplete="off" placeholder="숫자 6자리" aria-label="연결 코드"
                value={typed} onChange={(e) => setTyped(e.target.value)} maxLength={20}
              />
              <button className="text-btn primary" type="submit" disabled={connecting}>연결</button>
            </form>
            {connecting && <p role="status">연결하는 중…</p>}
          </>
        ) : (
          <>
            <p role="status">
              PC에 연결됨 · {chosen.length > 1 ? `파일 ${chosen.length}개` : chosen[0].name} ({(chosen.reduce((n, f) => n + f.size, 0) / 1e6).toFixed(1)}MB)
            </p>
            {progress ? (
              <div className="send-progress" role="status">
                <span>{progress.total > 1 ? `${progress.index + 1}/${progress.total} · ` : ''}보내는 중 {pct}%</span>
                <progress max={progress.size} value={progress.sent} />
              </div>
            ) : (
              <button className="sheet-btn primary" onClick={send}>{done ? '다시 보내기' : '보내기'}<small>PC의 받기 페이지가 저장합니다</small></button>
            )}
            {done && <p className="ok" role="status">{done}</p>}
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {connected && !progress && <button className="sheet-btn plain" onClick={forget}>다른 PC에 연결</button>}
        <button className="sheet-btn plain" onClick={onClose} disabled={!!progress}>닫기</button>
      </div>
    </div>
  );
}
