// 오너 사진을 흉내 낸 장면들. 브라우저 안에서 그리도록 함수 문자열로 넘긴다(page.evaluate / addInitScript).
// (실제 사진은 개인 문서라 넣지 않는다.) 세로 화면 카메라처럼 1440×1920.

/** 나뭇결 바닥 위 흰 종이 묶음, 위에 튀어나온 집게 (iPhone에서 인식이 안 됐던 장면) */
export const WOOD_PAPER = [[0.2, 0.2], [0.8, 0.18], [0.82, 0.84], [0.19, 0.86]].map(([x, y]) => ({ x: x * 1440, y: y * 1920 }));
export function drawWoodScene(c: HTMLCanvasElement, paper: { x: number; y: number }[]) {
  const g = c.getContext('2d')!;
  const { width: w, height: h } = c;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#8a5a2e';
  g.fillRect(0, 0, w, h);
  for (let y = 0; y < h; y += 4) { // 나뭇결: 진하고 연한 물결 줄
    g.strokeStyle = `rgba(${rnd() < 0.5 ? '40,20,5' : '200,150,90'},${0.2 + rnd() * 0.5})`;
    g.lineWidth = 1 + rnd() * 3;
    g.beginPath();
    for (let x = 0; x <= w; x += 40) g.lineTo(x, y + Math.sin(x / 90 + y / 50) * 6);
    g.stroke();
  }
  g.fillStyle = '#f2f1ea';
  g.beginPath(); paper.forEach((p) => g.lineTo(p.x, p.y)); g.closePath(); g.fill();
  g.fillStyle = '#333';
  for (let i = 0; i < 30; i++) g.fillRect(w * 0.28, h * (0.27 + i * 0.018), w * (0.3 + rnd() * 0.15), 6);
  g.fillStyle = '#2f5d4a'; // 집게: 종이 윗변에 걸쳐 밖으로 튀어나온다
  g.fillRect(w * 0.6, h * 0.14, w * 0.18, h * 0.08);
  g.fillStyle = '#c9c9c9';
  g.beginPath(); g.arc(w * 0.69, h * 0.12, w * 0.04, 0, 7); g.fill();
}

/** 어두운 책상 위 A4 묶음을 앞쪽에서 비스듬히(약 35°), 반짝이는 집게. 3D 투영으로 그리고 종이 네 모서리(px)를 돌려준다. */
export function drawObliqueScene(c: HTMLCanvasElement, W: number, H: number, F: number) {
  const g = c.getContext('2d')!;
  const rad = Math.PI / 180, pitch = 35 * rad, roll = 4 * rad, yaw = 3 * rad;
  // 종이 좌표(mm, 가운데 원점, y 아래로) → 화면 px
  const P = (x: number, y: number) => {
    let X = x * Math.cos(yaw), Y = y, Z = x * Math.sin(yaw);
    [Y, Z] = [Y * Math.cos(pitch), -Y * Math.sin(pitch) + Z * Math.cos(pitch) + 420];
    [X, Y] = [X * Math.cos(roll) - Y * Math.sin(roll), X * Math.sin(roll) + Y * Math.cos(roll)];
    return { x: W / 2 + F * X / Z, y: H / 2 + 60 + F * Y / Z };
  };
  const poly = (pts: [number, number][], fill: string) => {
    g.fillStyle = fill; g.beginPath();
    pts.forEach(([x, y]) => { const p = P(x, y); g.lineTo(p.x, p.y); });
    g.closePath(); g.fill();
  };
  const rect = (x0: number, y0: number, x1: number, y1: number, fill: string) => poly([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], fill);
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  g.fillStyle = '#2a2b2f'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '0,0,0' : '90,90,100'},0.25)`; g.fillRect(rnd() * W, rnd() * H, 3, 3); }
  for (let k = 3; k >= 1; k--) rect(-105 + k * 0.3, -148.5 + k * 0.5, 105 + k * 0.3, 148.5 + k * 0.5, k % 2 ? '#d6d6d2' : '#e4e4df'); // 밑장
  rect(-105, -148.5, 105, 148.5, '#f3f2ec');
  rect(-80, -128, 40, -121, '#222'); // 제목
  for (let y = -110; y < 130; y += 6.5) rect(-82, y, -82 + 120 + rnd() * 45, y + 1.6, '#333'); // 글줄
  rect(-84, -40, 84, -39.4, '#444'); rect(-84, 20, 84, 20.6, '#444'); // 가로 괘선
  rect(28, -160, 72, -132, '#b9bcc2'); // 집게: 윗변 밖으로 튀어나온다
  rect(32, -158, 68, -150, '#eceef2');
  rect(44, -172, 56, -160, '#8d9096');
  return [[-105, -148.5], [105, -148.5], [105, 148.5], [-105, 148.5]].map(([x, y]) => P(x, y));
}

/** 노트북 위 여백 많은 종이 장면의 변형 */
export type LaptopOpts = {
  text: number; // 글자·표가 차지하는 종이 길이 비율 (위쪽부터). 0.2면 아래 80%가 빈 종이
  across: boolean; // 종이 긴 변이 노트북 긴 변과 엇갈림(노트북 밖으로 삐져나옴). false면 같은 방향(노트북 테두리와 가깝다)
  laptop: 'silver' | 'white' | 'gray';
  tilt: number; // 카메라 기울기(도). 0이면 정면
  light: boolean; // 한쪽이 어두운 조명 그라데이션
  seed?: number;
};

/**
 * 밝은 책상 위 노트북(아래쪽은 화면 밖), 그 위에 흰 A4. 글자는 종이 위쪽에만 있고 나머지는 빈 종이. 위로 케이블.
 * 흰 종이와 은색·흰 노트북의 대비가 낮다 (연달아 찍던 2번째 장, 영수증 둘째 장처럼 여백 많은 A4가 인식되지 않던 장면).
 * 바닥(책상) 위 mm 좌표를 카메라 기울기로 투영해 그린다. 종이 네 모서리(px, 왼위부터 시계 방향)를 돌려준다.
 */
export function drawLaptopScene(c: HTMLCanvasElement, o: LaptopOpts) {
  const g = c.getContext('2d')!;
  const W = c.width, H = c.height, F = 0.72 * H;
  let seed = o.seed ?? 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const rad = Math.PI / 180, pitch = o.tilt * rad, roll = (o.tilt ? 2 : 0.8) * rad;
  const P = (x: number, y: number) => { // 책상 mm(가운데 원점, y 아래) → 화면 px
    let Y = y * Math.cos(pitch);
    const Z = -y * Math.sin(pitch) + 340;
    let X = x;
    [X, Y] = [X * Math.cos(roll) - Y * Math.sin(roll), X * Math.sin(roll) + Y * Math.cos(roll)];
    return { x: W / 2 + F * X / Z, y: H / 2 + F * Y / Z };
  };
  const path = (pts: [number, number][]) => { g.beginPath(); pts.forEach(([x, y]) => { const p = P(x, y); g.lineTo(p.x, p.y); }); g.closePath(); };
  /** 둥근 모서리 사각형 (책상 위) */
  const round = (x0: number, y0: number, x1: number, y1: number, r: number) => {
    const pts: [number, number][] = [];
    const arc = (cx: number, cy: number, a0: number) => { for (let k = 0; k <= 6; k++) { const a = (a0 + k * 15) * rad; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
    arc(x1 - r, y0 + r, -90); arc(x1 - r, y1 - r, 0); arc(x0 + r, y1 - r, 90); arc(x0 + r, y0 + r, 180);
    path(pts);
  };
  // 책상
  g.fillStyle = '#d6d1c7'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 5000; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '120,115,105' : '245,242,236'},0.16)`; g.fillRect(rnd() * W, rnd() * H, 2, 2); }
  // 케이블 (화면 위쪽, 책상 위)
  g.strokeStyle = '#1e1e20'; g.lineCap = 'round';
  for (const [x0, x1, w] of [[-120, -60, 7], [-20, 40, 6], [60, 150, 8]]) {
    g.lineWidth = w * F / 340; g.beginPath();
    for (let t = 0; t <= 1.0001; t += 0.05) { const p = P(x0 + (x1 - x0) * t + 25 * Math.sin(t * 6 + x0), -260 + 110 * t); g.lineTo(p.x, p.y); }
    g.stroke();
  }
  // 노트북: 긴 변(304mm)이 화면 세로, 아래쪽은 화면 밖까지
  const LX = 106, LY0 = -178, LY1 = 250;
  const body = { silver: ['#d3d5d6', '#b8bbbd', '#9fa2a4'], white: ['#eeeeec', '#e2e2df', '#c9c9c5'], gray: ['#9a9da1', '#83868a', '#6c6f73'] }[o.laptop];
  const a = P(0, LY0), b = P(0, LY1);
  const grad = g.createLinearGradient(a.x, a.y, b.x, b.y);
  grad.addColorStop(0, body[0]); grad.addColorStop(1, body[1]);
  g.fillStyle = body[2]; round(-LX - 1, LY0 - 1, LX + 1, LY1 + 1, 9); g.fill(); // 테두리 (살짝 어두운 모서리)
  g.fillStyle = grad; round(-LX, LY0, LX, LY1, 8); g.fill();
  // 종이(A4): 같은 방향이면 210×297을 노트북 위 가운데에(변이 노트북 테두리와 몇 mm), 엇갈리면 297×210(양옆이 밖으로 나간다)
  const [pw, ph] = o.across ? [297, 210] : [210, 297];
  const cx = o.across ? 6 : 2, cy = o.across ? -40 : -20;
  const turn = (o.across ? -2.5 : 1.5) * rad;
  const corner = (dx: number, dy: number): [number, number] => [cx + dx * Math.cos(turn) - dy * Math.sin(turn), cy + dx * Math.sin(turn) + dy * Math.cos(turn)];
  const paper = [corner(-pw / 2, -ph / 2), corner(pw / 2, -ph / 2), corner(pw / 2, ph / 2), corner(-pw / 2, ph / 2)];
  g.fillStyle = 'rgba(0,0,0,0.07)'; path(paper.map(([x, y]) => [x + 1.5, y + 2.5])); g.fill(); // 얇은 그림자
  g.fillStyle = '#efefec'; path(paper); g.fill();
  // 글자·표: 종이 위쪽 text 비율 안에만 (종이 좌표 u,v ∈ [0,1])
  const at = (u: number, v: number): [number, number] => corner((u - 0.5) * pw, (v - 0.5) * ph);
  const box = (u0: number, v0: number, u1: number, v1: number, fill: string) => { g.fillStyle = fill; path([at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)]); g.fill(); };
  const top = 0.07, end = top + o.text * 0.86;
  box(0.25, top, 0.75, top + 0.018, '#2a2a2a'); // 제목
  for (let v = top + 0.04; v < end; v += 0.022) box(0.09, v, 0.09 + 0.5 + rnd() * 0.32, v + 0.006, '#4a4a4a'); // 글줄
  if (o.text >= 0.4) { // 표: 칸 몇 개를 회색으로
    const t0 = top + 0.06, t1 = Math.min(end, t0 + 0.25);
    for (let k = 0; k <= 6; k++) box(0.09 + k * 0.137, t0, 0.09 + k * 0.137 + 0.003, t1, '#555');
    box(0.09, t0, 0.912, t0 + 0.003, '#555'); box(0.09, t1, 0.912, t1 + 0.003, '#555');
    box(0.364, t0, 0.638, t1, 'rgba(90,90,90,0.35)');
  }
  // 조명: 한쪽이 어둡다
  if (o.light) {
    const lg = g.createLinearGradient(0, 0, W, H * 0.6);
    lg.addColorStop(0, 'rgba(0,0,0,0)'); lg.addColorStop(1, 'rgba(0,0,0,0.28)');
    g.fillStyle = lg; g.fillRect(0, 0, W, H);
  }
  return paper.map(([x, y]) => P(x, y));
}

/** 평가용 변형 전부: 여백(글자 20/50/80%) × 종이 방향 × 노트북 색 × 기울기(0/12/25°) × 조명(있음/없음) = 108장 */
export const LAPTOP_VARIANTS: (LaptopOpts & { name: string })[] = [];
for (const text of [0.2, 0.5, 0.8]) for (const across of [false, true]) for (const laptop of ['silver', 'white', 'gray'] as const)
  for (const tilt of [0, 12, 25]) for (const light of [false, true])
    LAPTOP_VARIANTS.push({ text, across, laptop, tilt, light, seed: LAPTOP_VARIANTS.length + 3, name: `t${text * 100}-${across ? 'across' : 'along'}-${laptop}-${tilt}°${light ? '-light' : ''}` });
