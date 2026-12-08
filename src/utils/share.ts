// izi-filter src/utils/share.ts에서 가져와 공유와 저장(다운로드)을 나눴다.
// iOS는 PDF를 만드는 동안 '사용자 동작' 권한이 끝날 수 있어서, 준비된 뒤 버튼을 한 번 더 누르게 한다.
type ShareNav = Navigator & { canShare?: (data: ShareData) => boolean };

/** 여러 파일 공유(Web Share level 2). iOS 공유 시트에서 사진이면 "이미지 저장"으로 사진 앱에 들어간다. */
export function canShareFiles(files: File[]) {
  return !!files.length && !!(navigator as ShareNav).canShare?.({ files });
}

export async function shareFiles(files: File[]): Promise<'shared' | 'aborted' | 'failed'> {
  try {
    await navigator.share(files.length === 1 ? { files, title: files[0].name } : { files });
    return 'shared';
  } catch (e) {
    return (e as Error).name === 'AbortError' ? 'aborted' : 'failed';
  }
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** scan-20261209-140501.pdf. prefix는 작업 공간의 파일 이름 앞말 */
export function timestampName(ext: string, prefix = 'scan') {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${prefix}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${ext}`;
}

/** 한 파일이면 그대로, 여러 개면 ZIP 한 개로 내려받는다 (공유가 안 될 때의 대체 경로) */
export async function downloadFiles(files: File[], zipName: string) {
  downloadFile(files.length === 1 ? files[0] : new File([await zip(files)], zipName, { type: 'application/zip' }));
}

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(b: Uint8Array, c = ~0) {
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
  return c;
}

/**
 * 압축하지 않는(STORE) ZIP. JPEG·PDF는 이미 압축돼 있어 더 줄지 않는다. 이름은 UTF-8(한글).
 * 파일을 하나씩 조각내 읽어 CRC만 구하고, 내용은 원래 Blob을 그대로 이어 붙인다: 큰 보관함도 메모리에 한꺼번에 올리지 않는다.
 * ponytail: ZIP64 없음. 파일 하나·전체가 4GB를 넘으면 안 된다.
 */
export async function zip(files: { name: string; blob: Blob; time?: number }[] | File[]): Promise<Blob> {
  const parts: BlobPart[] = [];
  const dir: Uint8Array<ArrayBuffer>[] = [];
  let off = 0;
  const enc = new TextEncoder();
  for (const f of files) {
    const blob = f instanceof Blob ? f : f.blob;
    const t = new Date((f instanceof File ? f.lastModified : f.time) || Date.now());
    let c = ~0;
    for (let at = 0; at < blob.size; at += 4 << 20) c = crc32(new Uint8Array(await blob.slice(at, at + (4 << 20)).arrayBuffer()), c);
    const crc = ~c >>> 0;
    const name = enc.encode(f.name);
    const dosTime = (t.getHours() << 11) | (t.getMinutes() << 5) | (t.getSeconds() >> 1);
    const dosDate = ((Math.max(1980, t.getFullYear()) - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate();
    const head = (central: boolean) => {
      const h = new DataView(new ArrayBuffer((central ? 46 : 30) + name.length));
      let i = 0;
      const u16 = (v: number) => { h.setUint16(i, v, true); i += 2; };
      const u32 = (v: number) => { h.setUint32(i, v, true); i += 4; };
      u32(central ? 0x02014b50 : 0x04034b50);
      if (central) u16(20);
      u16(20); u16(0x0800); u16(0); u16(dosTime); u16(dosDate); u32(crc); u32(blob.size); u32(blob.size); u16(name.length); u16(0);
      if (central) { u16(0); u16(0); u16(0); u32(0); u32(off); }
      const b = new Uint8Array(h.buffer);
      b.set(name, i);
      return b;
    };
    const local = head(false);
    dir.push(head(true));
    parts.push(local, blob);
    off += local.length + blob.size;
  }
  const size = dir.reduce((n, d) => n + d.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, dir.length, true);
  end.setUint16(10, dir.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, off, true);
  return new Blob([...parts, ...dir, end.buffer], { type: 'application/zip' });
}
