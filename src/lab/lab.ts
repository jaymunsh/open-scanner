// M0 실험 페이지: iPhone에서 카메라 실제 해상도와 OpenCV.js 로드·처리 속도를 잰다.
import { grabFrames } from '../camera/grab';
import { scan } from '../scan/client';
import { DETECT_SIZE, detectQuad, warpQuad, type Quad } from '../scan/detect';
import { loadOpenCV, type CV } from '../scan/opencv';
import { loadImageFile, toCanvas } from '../utils/image';

document.body.innerHTML = `
<style>
  body { margin: 0; padding: max(16px, env(safe-area-inset-top)) 16px 40px; background: #111; color: #eee;
    font: 14px/1.5 -apple-system, BlinkMacSystemFont, sans-serif; }
  h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 24px 0 8px; }
  p { color: #aaa; margin: 4px 0; }
  button, label.btn { display: inline-block; vertical-align: top; box-sizing: border-box; line-height: 24px; min-height: 44px; padding: 10px 14px; margin: 4px 4px 4px 0; border: 0;
    border-radius: 10px; background: #2a2a2e; color: #fff; font: inherit; }
  button:disabled { opacity: .4; }
  pre { white-space: pre-wrap; background: #000; padding: 10px; border-radius: 8px; font-size: 12px; min-height: 2em; }
  .stage { position: relative; background: #000; }
  .stage video, .stage canvas { width: 100%; display: block; }
  .stage canvas.overlay { position: absolute; inset: 0; height: 100%; pointer-events: none; }
</style>
<h1>Open Scanner 실험</h1>
<p>결과를 길게 눌러 복사하거나 아래 &lsquo;결과 복사&rsquo;를 눌러 보내 주세요.</p>

<h2>1. 카메라 해상도</h2>
<p>여러 요청값으로 카메라를 켜서 실제로 받은 크기를 잽니다.</p>
<button id="cam">카메라 해상도 측정</button>
<label class="btn">기본 카메라 앱으로 찍기<input id="native" type="file" accept="image/*" capture="environment" hidden></label>
<pre id="camOut"></pre>

<h2>2. OpenCV.js 로드·속도</h2>
<p>소스: 카메라 한 프레임 → 없으면 만든 샘플 문서 이미지. 직접 사진을 골라도 됩니다.</p>
<button id="cv">OpenCV 측정</button>
<label class="btn">사진으로 측정<input id="pick" type="file" accept="image/*" hidden></label>
<pre id="cvOut"></pre>
<div class="stage"><canvas id="result"></canvas></div>

<h2>3. 겹쳐 찍기 (Worker)</h2>
<p>카메라 원본 프레임 4장을 Worker로 보내 정렬·평균하는 시간을 잽니다. 폰을 손에 들고 눌러 주세요.</p>
<button id="stack">겹쳐 찍기 측정</button>
<pre id="stackOut"></pre>

<h2>4. 실시간 인식 미리보기</h2>
<p>종이를 비추면 초록 사각형이 따라와야 합니다. 초당 처리 횟수를 표시합니다.</p>
<button id="live">실시간 인식 켜기</button>
<pre id="liveOut"></pre>
<div class="stage"><video id="video" playsinline muted></video><canvas id="overlay" class="overlay"></canvas></div>

<h2>결과</h2>
<button id="copy">결과 복사</button>
`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const log = (id: string, line: string) => { $(id).textContent += line + '\n'; };
const ms = (t: number) => `${t.toFixed(0)}ms`;
const video = $<HTMLVideoElement>('video');

async function openCamera(constraints: MediaTrackConstraints): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, ...constraints }, audio: false });
  const v = document.createElement('video');
  v.playsInline = true; v.muted = true; v.srcObject = stream;
  await v.play();
  (stream as MediaStream & { video?: HTMLVideoElement }).video = v;
  return stream;
}

// 1. 카메라 해상도
$('cam').onclick = async () => {
  $('camOut').textContent = `UA: ${navigator.userAgent}\n`;
  if (!navigator.mediaDevices?.getUserMedia) return log('camOut', '카메라 사용 불가 (HTTPS 필요)');
  const tries: [string, MediaTrackConstraints][] = [
    ['4032×3024 (4:3)', { width: { ideal: 4032 }, height: { ideal: 3024 }, aspectRatio: { ideal: 4 / 3 } }],
    ['3840×2160 (16:9)', { width: { ideal: 3840 }, height: { ideal: 2160 } }],
    ['1920×1440 (4:3)', { width: { ideal: 1920 }, height: { ideal: 1440 } }],
    ['요청 없음', {}],
  ];
  for (const [name, c] of tries) {
    try {
      const s = await openCamera(c);
      const t = s.getVideoTracks()[0];
      const st = t.getSettings();
      const caps = t.getCapabilities?.() as MediaTrackCapabilities | undefined;
      const v = (s as MediaStream & { video: HTMLVideoElement }).video;
      log('camOut', `${name} → 받음 ${st.width}×${st.height}, 프레임 ${v.videoWidth}×${v.videoHeight}`
        + (caps?.width ? `, 최대 ${caps.width.max}×${caps.height?.max}` : ''));
      s.getTracks().forEach((x) => x.stop());
    } catch (e) {
      log('camOut', `${name} → 실패: ${(e as Error).name}`);
    }
  }
};
$<HTMLInputElement>('native').onchange = async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  const img = await loadImageFile(f);
  log('camOut', `기본 카메라 앱 사진 → ${img.width}×${img.height} (${(f.size / 1e6).toFixed(1)}MB)`);
};

// 2. OpenCV 측정
let cvPromise: Promise<CV> | null = null;
async function cvTimed(out: string): Promise<CV> {
  if (!cvPromise) {
    const t0 = performance.now();
    cvPromise = loadOpenCV();
    await cvPromise;
    log(out, `OpenCV 로드+초기화: ${ms(performance.now() - t0)} (두 번째 실행부터는 캐시)`);
  }
  return cvPromise;
}

/** 카메라가 없을 때 쓰는 샘플: 책상 위에 비스듬히 놓인 A4 문서 */
function sampleDocument(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 4032; c.height = 3024;
  const g = c.getContext('2d')!;
  g.fillStyle = '#6b4f3a'; g.fillRect(0, 0, c.width, c.height);
  g.save();
  g.translate(2016, 1512); g.rotate(-0.12); g.transform(1, 0, -0.08, 0.92, 0, 0);
  g.fillStyle = '#f5f3ee'; g.fillRect(-1050, -1400, 2100, 2800);
  g.fillStyle = '#333';
  g.font = 'bold 110px sans-serif'; g.fillText('견적서 SAMPLE', -900, -1150);
  for (let i = 0; i < 30; i++) g.fillRect(-900, -950 + i * 75, 1500 + ((i * 37) % 300), 26);
  g.restore();
  return c;
}

async function measure(source: HTMLCanvasElement, label: string) {
  $('cvOut').textContent = `소스: ${label} ${source.width}×${source.height}\n`;
  try {
    const cv = await cvTimed('cvOut');
    const k = DETECT_SIZE / Math.min(source.width, source.height);
    const small = toCanvas(source, source.width, source.height, Math.round(Math.max(source.width, source.height) * k));
    const smallMat = cv.imread(small);
    let quad: Quad | null = null;
    const N = 20;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) quad = detectQuad(cv, smallMat);
    smallMat.delete();
    log('cvOut', `사각형 찾기 (${small.width}×${small.height}): 평균 ${((performance.now() - t0) / N).toFixed(1)}ms → ${quad ? '찾음' : '못 찾음'}`);
    const full: Quad = quad
      ? quad.map((p) => ({ x: p.x / k, y: p.y / k })) as Quad
      : [{ x: 0, y: 0 }, { x: source.width, y: 0 }, { x: source.width, y: source.height }, { x: 0, y: source.height }];
    if (quad) log('cvOut', `모서리: ${full.map((p) => `(${Math.round(p.x)},${Math.round(p.y)})`).join(' ')}`);
    const srcMat = cv.imread(source);
    const t1 = performance.now();
    const flatMat = warpQuad(cv, srcMat, full);
    log('cvOut', `원근 보정 (원본 해상도 → ${flatMat.cols}×${flatMat.rows}): ${ms(performance.now() - t1)}`);
    const flat = document.createElement('canvas');
    cv.imshow(flat, flatMat);
    [srcMat, flatMat].forEach((m) => m.delete());
    // 결과 보기: 원본 위에 사각형 + 펴진 결과
    const view = $<HTMLCanvasElement>('result');
    const preview = toCanvas(source, source.width, source.height, 1200);
    const s = preview.width / source.width;
    view.width = preview.width + Math.round(flat.width * preview.height / flat.height);
    view.height = preview.height;
    const g = view.getContext('2d')!;
    g.drawImage(preview, 0, 0);
    drawQuad(g, full.map((p) => ({ x: p.x * s, y: p.y * s })) as Quad);
    g.drawImage(flat, preview.width, 0, view.width - preview.width, view.height);
  } catch (e) {
    log('cvOut', `실패: ${(e as Error).message}`);
  }
}

function drawQuad(g: CanvasRenderingContext2D, q: Quad) {
  g.beginPath();
  q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
  g.closePath();
  g.fillStyle = 'rgba(46, 204, 113, .3)'; g.fill();
  g.lineWidth = 3; g.strokeStyle = '#2ecc71'; g.stroke();
}

$('cv').onclick = async () => {
  let src: HTMLCanvasElement | null = null;
  try {
    const s = await openCamera({ width: { ideal: 4032 }, height: { ideal: 3024 }, aspectRatio: { ideal: 4 / 3 } });
    const v = (s as MediaStream & { video: HTMLVideoElement }).video;
    await new Promise((r) => setTimeout(r, 500)); // 노출이 잡힐 때까지
    src = toCanvas(v, v.videoWidth, v.videoHeight);
    s.getTracks().forEach((x) => x.stop());
  } catch { /* 카메라 없음 → 샘플 */ }
  await measure(src ?? sampleDocument(), src ? '카메라' : '샘플 문서');
};
$<HTMLInputElement>('pick').onchange = async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  const img = await loadImageFile(f);
  await measure(toCanvas(img, img.width, img.height), '고른 사진');
};

// 3. 실시간 인식
let liveStream: MediaStream | null = null;
$('live').onclick = async () => {
  if (liveStream) {
    liveStream.getTracks().forEach((t) => t.stop());
    liveStream = null;
    $('live').textContent = '실시간 인식 켜기';
    return;
  }
  $('liveOut').textContent = '';
  try {
    const cv = await cvTimed('liveOut');
    liveStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 4032 }, height: { ideal: 3024 }, aspectRatio: { ideal: 4 / 3 } },
      audio: false,
    });
    video.srcObject = liveStream;
    await video.play();
    $('live').textContent = '실시간 인식 끄기';
    const overlay = $<HTMLCanvasElement>('overlay');
    const small = document.createElement('canvas');
    const sg = small.getContext('2d', { willReadFrequently: true })!;
    let frames = 0, spent = 0, last = performance.now();
    const loop = () => {
      if (!liveStream) return;
      const w = video.videoWidth, h = video.videoHeight;
      if (w) {
        const k = DETECT_SIZE / Math.min(w, h);
        small.width = Math.round(w * k); small.height = Math.round(h * k);
        const t0 = performance.now();
        sg.drawImage(video, 0, 0, small.width, small.height);
        const m = cv.imread(small);
        const q = detectQuad(cv, m);
        m.delete();
        spent += performance.now() - t0; frames++;
        overlay.width = small.width; overlay.height = small.height;
        const g = overlay.getContext('2d')!;
        g.clearRect(0, 0, small.width, small.height);
        if (q) drawQuad(g, q);
        if (performance.now() - last > 1000) {
          $('liveOut').textContent = `영상 ${w}×${h}, 인식 ${small.width}×${small.height}: 초당 ${frames}회, 1회 ${(spent / frames).toFixed(1)}ms`;
          frames = 0; spent = 0; last = performance.now();
        }
      }
      requestAnimationFrame(loop);
    };
    loop();
  } catch (e) {
    log('liveOut', `실패: ${(e as Error).message}`);
  }
};

$('stack').onclick = async () => {
  $('stackOut').textContent = '';
  try {
    const s = await openCamera({ width: { ideal: 4032 }, height: { ideal: 3024 }, aspectRatio: { ideal: 4 / 3 } });
    const v = (s as MediaStream & { video: HTMLVideoElement }).video;
    await new Promise((r) => setTimeout(r, 500));
    const t0 = performance.now();
    await scan.ready();
    log('stackOut', `Worker + OpenCV 준비: ${ms(performance.now() - t0)}`);
    const t1 = performance.now();
    const frames = await grabFrames(v, 4);
    const t2 = performance.now();
    const r = await scan.capture(frames);
    s.getTracks().forEach((x) => x.stop());
    log('stackOut', `프레임 4장 받기: ${ms(t2 - t1)}, 정렬·평균·JPEG: ${ms(performance.now() - t2)} → ${r.width}×${r.height}, 4장 중 ${r.used}장 사용`);
  } catch (e) {
    log('stackOut', `실패: ${(e as Error).message}`);
  }
};

$('copy').onclick = async () => {
  const text = ['camOut', 'cvOut', 'stackOut', 'liveOut'].map((id) => $(id).textContent).join('\n');
  try { await navigator.clipboard.writeText(text); $('copy').textContent = '복사됨'; }
  catch { $('copy').textContent = '복사 실패 — 길게 눌러 복사하세요'; }
};
