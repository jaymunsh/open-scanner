// 새로 바뀐 점. 기능을 더해 배포할 때 맨 위에 항목 하나를 더한다: id는 배포 날짜('YYYY-MM-DD', 같은 날 또 내면 뒤에 -2).
// 업데이트한 뒤 처음 열면 마지막으로 본 id보다 새 항목만 한 번 보여 준다 (처음 설치한 사람에게는 보여 주지 않는다).
export type Change = { id: string; title: string; items: string[] };

export const CHANGELOG: Change[] = [
  {
    id: '2026-12-17-2',
    title: '12월 17일 (2)',
    items: [
      '여백이 많은 종이나 노트북 위에 놓인 종이도 더 잘 찾아요. 종이를 화면 가득 가까이 찍어도 모서리를 잡아요.',
    ],
  },
  {
    id: '2026-12-17',
    title: '12월 17일',
    items: [
      '찍은 사진에서 문서 모서리를 놓치면(흰 종이가 밝은 노트북 위에 있을 때 등) 기본 사각형 대신 찍을 때 화면에 보이던 테두리를 쓰고, 못 찾았을 때는 직접 맞추라고 알려요.',
    ],
  },
  {
    id: '2026-12-11',
    title: '12월 11일',
    items: [
      '문서 안에서 사진을 골라 다른 공간으로 옮기거나(새 문서로 떼어내기), 고른 사진만 내보내거나 지울 수 있어요. 검토 화면의 썸네일 줄 끝 ‘선택’.',
      '옮길 곳을 고를 때 ‘새 작업 공간’을 바로 만들어 그리로 옮길 수 있어요.',
      '보관함에서 문서 여러 개를 고른 순서대로 하나로 합칠 수 있어요. 원본은 남기거나 지울 수 있어요.',
      'PC 받기 주소를 설정과 PC로 보내기 화면에서 복사하거나 공유(카카오톡·에어드롭)할 수 있어요.',
      '새 버전이 나오면 아래에 알려 드리고, ‘업데이트’를 누를 때만 바꿔요. 찍거나 고치는 중에는 알리지 않아요.',
    ],
  },
];

const KEY = 'os-seen-changes';
const latest = () => CHANGELOG[0]?.id ?? '';

/** 아직 보지 않은 항목. firstRun(처음 설치)이면 보지 않은 것으로 치지 않고 다 본 것으로 적어 둔다. */
export function unseenChanges(firstRun: boolean): Change[] {
  try {
    const seen = localStorage.getItem(KEY);
    if (firstRun) { localStorage.setItem(KEY, latest()); return []; }
    return CHANGELOG.filter((c) => !seen || c.id > seen);
  } catch { return []; }
}
export function markChangesSeen() {
  try { localStorage.setItem(KEY, latest()); } catch { /* 이번 실행에만 */ }
}
