// PC로 보내기: 폰 → PC 브라우저로 WebRTC 데이터 채널(P2P)로 파일을 보낸다.
// 연결 중개(signaling)는 PeerJS 기본 공개 브로커(0.peerjs.com), 주소 찾기는 공개 STUN만 쓴다.
// ponytail: 공개 브로커는 보장 없는 무료 서비스. 끊기거나 느려지면 peerjs-server를 직접 띄우고 new Peer(id, { host, port, path })로 바꾼다.
// ponytail: TURN이 없어 셀룰러↔와이파이처럼 서로 다른 네트워크(대칭 NAT)에서는 연결이 안 될 수 있다. 필요하면 iceServers에 TURN을 넣는다.
import type { DataConnection, Peer, PeerOptions } from 'peerjs';

export const PEER_PREFIX = 'open-scanner-pc-';
export const MAX_BYTES = 300 * 1024 * 1024; // 파일 하나 상한
const CHUNK = 64 * 1024;
const HIGH_WATER = 4 * 1024 * 1024; // 보내기 버퍼가 이만큼 차면 잠깐 기다린다

export const PEER_OPTIONS: PeerOptions = {
  config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }] },
  debug: 0,
};

export const ALLOWED: Record<string, { ext: string; magic: number[] }> = {
  'application/pdf': { ext: '.pdf', magic: [0x25, 0x50, 0x44, 0x46, 0x2d] }, // %PDF-
  'image/jpeg': { ext: '.jpg', magic: [0xff, 0xd8, 0xff] },
  'application/zip': { ext: '.zip', magic: [0x50, 0x4b, 0x03, 0x04] }, // PK: 보관함 백업·사진 묶음
};

/** 폰 → PC 메시지. 파일은 file → (ArrayBuffer 조각들) → end 순서. PC는 saved나 error로 답한다. */
export type Header = { t: 'file'; id: number; name: string; type: string; size: number };
export type Msg = Header | { t: 'end'; id: number } | { t: 'saved'; id: number; name: string } | { t: 'error'; id: number; reason: string };

/** 받기 페이지를 열 때마다 새로 만드는 6자리 숫자 코드 */
export const newCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0');

/** QR 글자나 붙여 넣은 주소·숫자에서 6자리 코드를 꺼낸다 */
export function parseCode(s: string): string | null {
  const m = s.match(/(?:pc=)?(\d{3})\s?(\d{3})\b/);
  return m ? m[1] + m[2] : null;
}

/** QR에 넣는 글자: 폰 기본 카메라로 찍어도 앱이 열리게 주소 형태로 */
export const qrText = (code: string) => `${location.origin}/#pc=${code}`;

/** 받은 이름을 안전한 파일 이름으로: 폴더 경로·금지 문자·Windows 예약어를 없애고 확장자는 내용 종류로 */
export function safeName(raw: string, ext: string): string {
  let s = String(raw).split(/[/\\]/).pop()!
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\.[^.]*$/, '')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 100);
  if (!s || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = `scan-${Date.now()}`;
  return s + ext;
}

export function hasMagic(head: Uint8Array, type: string) {
  const m = ALLOWED[type]?.magic;
  return !!m && m.every((b, i) => head[i] === b);
}

export async function loadPeer(): Promise<typeof Peer> {
  return (await import('peerjs')).Peer;
}

/** peer의 첫 오류나 open을 기다린다 */
export function peerReady(peer: Peer, ms = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (peer.open) return resolve();
    const t = setTimeout(() => reject(new Error('연결 중개 서버에 닿지 못했습니다. 인터넷 연결을 확인해 주세요.')), ms);
    peer.once('open', () => { clearTimeout(t); resolve(); });
    peer.once('error', (e) => { clearTimeout(t); reject(e); });
  });
}

/** PeerJS 오류를 사람이 읽을 이유로 */
export function reason(e: unknown): string {
  const type = (e as { type?: string })?.type;
  if (type === 'peer-unavailable') return 'PC 받기 페이지를 찾지 못했습니다. 코드가 맞는지, PC에서 받기 페이지가 열려 있는지 확인해 주세요.';
  if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed')
    return '연결 중개 서버에 닿지 못했습니다. 인터넷 연결을 확인해 주세요.';
  if (type === 'browser-incompatible') return '이 브라우저는 직접 전송(WebRTC)을 지원하지 않습니다.';
  return e instanceof Error && e.message ? e.message : '연결에 실패했습니다.';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let seq = 0;

/** 파일 하나를 조각내 보내고 PC가 저장했다는 답을 기다린다. onProgress는 보낸 바이트. */
export async function sendFile(conn: DataConnection, file: File, onProgress: (sent: number) => void): Promise<string> {
  const id = ++seq;
  const answer = new Promise<string>((resolve, reject) => {
    const onData = (d: unknown) => {
      if (typeof d !== 'string') return;
      const m = JSON.parse(d) as Msg;
      if (m.id !== id) return;
      off();
      if (m.t === 'saved') resolve(m.name);
      else if (m.t === 'error') reject(new Error(`PC가 받지 않았습니다: ${m.reason}`));
    };
    const onClose = () => { off(); reject(new Error('PC와 연결이 끊겼습니다. PC에서 받기 페이지를 닫았는지 확인해 주세요.')); };
    const off = () => { conn.off('data', onData); conn.off('close', onClose); };
    conn.on('data', onData);
    conn.on('close', onClose);
  });
  answer.catch(() => {}); // 보내는 도중 실패해도 처리 안 된 거부로 남지 않게
  conn.send(JSON.stringify({ t: 'file', id, name: file.name, type: file.type, size: file.size } satisfies Header));
  for (let at = 0; at < file.size; at += CHUNK) {
    if (!conn.open) break;
    conn.send(await file.slice(at, at + CHUNK).arrayBuffer());
    // ponytail: 버퍼 상태를 짧게 확인하며 기다린다. 느리면 bufferedamountlow 이벤트로
    while (conn.open && conn.dataChannel.bufferedAmount + ((conn as unknown as { bufferSize?: number }).bufferSize ?? 0) * CHUNK > HIGH_WATER) await sleep(15);
    onProgress(Math.min(file.size, at + CHUNK));
  }
  if (conn.open) conn.send(JSON.stringify({ t: 'end', id } satisfies Msg));
  return answer;
}
