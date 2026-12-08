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
