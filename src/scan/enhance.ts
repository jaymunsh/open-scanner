import type { CV } from './opencv';

export type Filter = 'sharp' | 'bw' | 'original';
export const FILTERS: { id: Filter; label: string }[] = [
  { id: 'sharp', label: '선명' },
  { id: 'bw', label: '흑백' },
  { id: 'original', label: '원본' },
];

/**
 * 조명 평탄화: 글자를 지운 흐린 배경으로 나눠 종이를 고르게 하얗게 만든다(그림자·조명 얼룩 제거).
 * 배경은 1/4 크기에서 구해 속도를 아낀다. rgb는 제자리에서 바뀐다.
 */
function flatten(cv: CV, rgb: CV) {
  const small = new cv.Mat();
  const bg = new cv.Mat();
  const k = Math.min(1, 800 / Math.max(rgb.cols, rgb.rows));
  // 굵은 제목 글자까지 덮을 만큼 크게 (긴 변의 약 2%). 작으면 굵은 글자 속이 회색으로 빈다.
  const ks = 2 * Math.round(Math.max(rgb.cols, rgb.rows) * k / 100) + 1;
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(ks, ks));
  try {
    cv.resize(rgb, small, new cv.Size(0, 0), k, k, cv.INTER_AREA);
    cv.dilate(small, small, kernel); // 밝은 종이가 어두운 글자를 덮는다
    cv.GaussianBlur(small, small, new cv.Size(0, 0), 8);
    cv.resize(small, bg, new cv.Size(rgb.cols, rgb.rows), 0, 0, cv.INTER_LINEAR);
    cv.divide(rgb, bg, rgb, 255);
  } finally {
    [small, bg, kernel].forEach((m) => m.delete());
  }
}

/** 원근 보정된 페이지(RGBA Mat)에 필터를 적용한 새 RGBA Mat을 돌려준다. 호출한 쪽이 delete한다. */
export function applyFilter(cv: CV, page: CV, filter: Filter): CV {
  const out = new cv.Mat();
  if (filter === 'original') { page.copyTo(out); return out; }
  const rgb = new cv.Mat();
  const blur = new cv.Mat();
  try {
    cv.cvtColor(page, rgb, cv.COLOR_RGBA2RGB);
    flatten(cv, rgb);
    if (filter === 'bw') {
      cv.cvtColor(rgb, rgb, cv.COLOR_RGB2GRAY);
      cv.threshold(rgb, rgb, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
      cv.cvtColor(rgb, out, cv.COLOR_GRAY2RGBA);
    } else {
      cv.GaussianBlur(rgb, rgb, new cv.Size(3, 3), 0); // 가벼운 노이즈 제거
      // 언샤프 마스크: 원본 + (원본 - 흐린 것) × 0.8
      const sigma = Math.max(1.5, Math.max(rgb.cols, rgb.rows) / 1500);
      cv.GaussianBlur(rgb, blur, new cv.Size(0, 0), sigma);
      cv.addWeighted(rgb, 1.8, blur, -0.8, 0, rgb);
      cv.cvtColor(rgb, out, cv.COLOR_RGB2RGBA);
    }
    return out;
  } finally {
    [rgb, blur].forEach((m) => m.delete());
  }
}
