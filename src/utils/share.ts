// izi-filter src/utils/share.ts에서 가져와 공유와 저장(다운로드)을 나눴다.
// iOS는 PDF를 만드는 동안 '사용자 동작' 권한이 끝날 수 있어서, 준비된 뒤 버튼을 한 번 더 누르게 한다.
type ShareNav = Navigator & { canShare?: (data: ShareData) => boolean };

export function canShareFile(file: File) {
  return !!(navigator as ShareNav).canShare?.({ files: [file] });
}

export async function shareFile(file: File): Promise<'shared' | 'aborted' | 'failed'> {
  try {
    await navigator.share({ files: [file], title: file.name });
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
