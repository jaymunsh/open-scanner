// 첫 실행 안내 3장. 건너뛸 수 있고, 한 번 보면 다시 뜨지 않는다.
import { useState } from 'react';

const KEY = 'os-onboarded';

export function useOnboarding() {
  const [show, setShow] = useState(() => { try { return !localStorage.getItem(KEY); } catch { return false; } });
  const done = () => {
    try { localStorage.setItem(KEY, '1'); } catch { /* 저장 불가: 다음 실행에 다시 보인다 */ }
    setShow(false);
  };
  return [show, done] as const;
}

/** 장마다 도형 그림: 종이·모서리 괄호·책·PDF를 같은 선으로 그린다 */
const ART = [
  <svg viewBox="0 0 160 120" key="0" aria-hidden="true">
    <rect x="52" y="22" width="56" height="76" rx="3" className="paper" transform="rotate(-6 80 60)" />
    <g className="lines" transform="rotate(-6 80 60)"><path d="M62 40h36M62 50h36M62 60h28M62 70h34" /></g>
    <path className="bracket" d="M36 30V18h12M124 30V18h-12M36 90v12h12M124 90v12h-12" />
  </svg>,
  <svg viewBox="0 0 160 120" key="1" aria-hidden="true">
    <path className="paper" d="M80 30c-12-8-28-10-46-9v66c18-1 34 1 46 9 12-8 28-10 46-9V21c-18-1-34 1-46 9z" />
    <path className="split" d="M80 22v84" />
    <g className="lines"><path d="M44 40h26M44 50h26M44 60h22M90 40h26M90 50h26M90 60h22" /></g>
  </svg>,
  <svg viewBox="0 0 160 120" key="2" aria-hidden="true">
    <rect x="30" y="30" width="44" height="58" rx="3" className="paper dim" />
    <rect x="40" y="24" width="44" height="58" rx="3" className="paper" />
    <path className="arrow" d="M96 56h26m-8-8 8 8-8 8" />
    <rect x="128" y="38" width="20" height="36" rx="3" className="bracket-box" />
  </svg>,
];

const STEPS = [
  { title: '비추면 알아서 찾아요', body: '종이에 카메라를 대면 네 모서리를 찾아 표시해요. ‘자동’을 켜면 잠깐 멈출 때 저절로 찍혀요.' },
  { title: '책은 두 쪽으로 나눠요', body: '아래에서 ‘책’을 고르거나 화면을 옆으로 밀어 바꿔요. 펼친 책을 한 번에 찍으면 두 쪽으로 나누고 휜 글줄을 펴요.' },
  { title: 'PDF로 모아 나눠 담아요', body: `다 찍었으면 ‘PDF 저장’. 왼쪽 위에 보이는 작업 공간(영수증, 계약서…)에 담기고, 공유하거나 PC 브라우저로 바로 보낼 수 있어요(PC에서 ${location.host}/receive 열기). 모든 처리는 이 폰 안에서만 해요.` },
];

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [i, setI] = useState(0);
  const last = i === STEPS.length - 1;
  return (
    <div className="onboarding" role="dialog" aria-label="처음 쓰는 방법">
      <button className="text-btn skip" onClick={onDone}>건너뛰기</button>
      <div className="onboarding-card" key={i}>
        <div className="onboarding-art">{ART[i]}</div>
        <h2>{STEPS[i].title}</h2>
        <p>{STEPS[i].body}</p>
      </div>
      <div className="dots" aria-hidden="true">{STEPS.map((_, k) => <i key={k} className={k === i ? 'on' : ''} />)}</div>
      <button className="sheet-btn primary onboarding-next" onClick={() => (last ? onDone() : setI(i + 1))}>
        {last ? '시작하기' : '다음'}
      </button>
    </div>
  );
}
