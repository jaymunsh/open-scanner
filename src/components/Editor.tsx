import { useEffect, useRef, useState } from 'react';
import type { Point, Quad, Split } from '../scan/detect';
import { FILTERS, type Filter } from '../scan/enhance';
import { WARN_TEXT, type Warn } from '../scan/quality';

type Props = {
  image: { blob: Blob; width: number; height: number }; // 촬영 원본
  quad: Quad;
  filter: Filter;
  /** 책 펼침: 두 쪽을 나누는 선. 없으면 한 장짜리 */
  split?: Split | null;
  /** 휜 페이지 펴기 켜기/끄기. undefined면 스위치를 숨긴다 */
  dewarp?: boolean;
  /** 셔터 사진 품질 경고: 위에 배너 + 다시 찍기 */
  warn?: Warn | null;
  /** 사진에서 모서리를 못 찾았다: live면 화면에 보이던 테두리를, none이면 기본 사각형을 놓았다 */
  missed?: 'live' | 'none';
  cancelLabel: string;
  onCancel: () => void;
  onConfirm: (quad: Quad, filter: Filter, book: { split: Split | null; dewarp: boolean }) => Promise<void>;
};

const HANDLE_PX = 12; // 화면에서 보이는 모서리 점 반지름
const LOUPE_PX = 120;

/** 찍은 사진 위에서 네 모서리를 손으로 끌어 맞추고 필터를 고른다. */
export function Editor({ image, quad: initial, filter: initialFilter, split: initialSplit, dewarp: initialDewarp, warn, missed, cancelLabel, onCancel, onConfirm }: Props) {
  const [quad, setQuad] = useState<Quad>(initial);
  const [split, setSplit] = useState<Split | null>(initialSplit ?? null);
  const [splitOn, setSplitOn] = useState(!!initialSplit);
  const [dewarp, setDewarp] = useState(!!initialDewarp);
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [scale, setScale] = useState(1); // 화면 px / 원본 px
  const [drag, setDrag] = useState<number | null>(null);
  const [loupeRight, setLoupeRight] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const display = useRef<HTMLImageElement | null>(null);
  const W = image.width, H = image.height;

  // 원본을 그대로 보여 준다. 확대경도 같은 이미지에서 잘라 그린다.
  useEffect(() => {
    const u = URL.createObjectURL(image.blob);
    const img = new Image();
    img.src = u;
    display.current = img;
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [image.blob]);

  useEffect(() => {
    const svg = svgRef.current!;
    const ro = new ResizeObserver(() => {
      const r = svg.getBoundingClientRect();
      setScale(Math.min(r.width / W, r.height / H) || 1);
    });
    ro.observe(svg);
    return () => ro.disconnect();
  }, [W, H]);

  function toImage(e: React.PointerEvent): Point {
    const m = svgRef.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: Math.min(W, Math.max(0, p.x)), y: Math.min(H, Math.max(0, p.y)) };
  }

  function drawLoupe(p: Point) {
    const c = loupeRef.current, d = display.current;
    if (!c || !d?.complete) return;
    setLoupeRight(p.x < W / 2); // 손가락·모서리를 가리지 않게 반대쪽에 띄운다
    const g = c.getContext('2d')!;
    const half = LOUPE_PX / 2 / (3 * scale); // 화면 대비 3배
    c.width = c.height = LOUPE_PX;
    g.fillStyle = '#000'; g.fillRect(0, 0, LOUPE_PX, LOUPE_PX);
    g.drawImage(d, p.x - half, p.y - half, half * 2, half * 2, 0, 0, LOUPE_PX, LOUPE_PX);
    g.strokeStyle = '#c6f36b'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(LOUPE_PX / 2, 0); g.lineTo(LOUPE_PX / 2, LOUPE_PX);
    g.moveTo(0, LOUPE_PX / 2); g.lineTo(LOUPE_PX, LOUPE_PX / 2); g.stroke();
  }

  // 끌 수 있는 점: 0~3 모서리, 4~5 나누는 선의 위·아래 끝
  const pointAt = (i: number) => (i < 4 ? quad[i] : split![i - 4]);
  function onDown(i: number, e: React.PointerEvent) {
    svgRef.current!.setPointerCapture(e.pointerId);
    setDrag(i);
    drawLoupe(pointAt(i));
  }
  function onMove(e: React.PointerEvent) {
    if (drag === null) return;
    const p = toImage(e);
    if (drag < 4) setQuad((q) => q.map((v, i) => (i === drag ? p : v)) as Quad);
    else setSplit((sp) => sp!.map((v, i) => (i === drag - 4 ? p : v)) as Split);
    drawLoupe(p);
  }

  async function confirm() {
    setBusy(true);
    // 무거운 처리 전에 '처리 중' 화면을 먼저 그린다.
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    try { await onConfirm(quad, filter, { split: splitOn ? split : null, dewarp }); } finally { setBusy(false); }
  }

  const r = HANDLE_PX / scale;
  return (
    <div className="editor" role="dialog" aria-label="모서리 맞추기">
      <header className="app-header">
        <button className="text-btn" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
        <span className="header-title">모서리 맞추기</span>
        <button className="text-btn primary" onClick={confirm} disabled={busy}>확인</button>
      </header>
      {warn && (
        <div className="warn-banner" role="alert">
          <span>{warn === 'blur' ? '흔들렸어요' : '빛 반사가 있어요'}<small>{warn === 'blur' ? '글자가 흐릴 수 있어요' : WARN_TEXT.glare.split(', ')[1]}</small></span>
          <button onClick={onCancel} disabled={busy}>다시 찍기</button>
        </div>
      )}
      {missed && (
        <p className="miss-note" role="status">
          {missed === 'live'
            ? <>사진에서 다시 찾지 못해 화면에 보이던 테두리를 놓았어요<small>모서리가 종이에 맞는지 확인해 주세요</small></>
            : <>자동으로 못 찾았어요<small>모서리를 직접 맞춰 주세요. 종이와 바닥 색이 다를수록 잘 찾아요</small></>}
        </p>
      )}
      <div className="editor-stage">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="xMidYMid meet"
          onPointerMove={onMove}
          onPointerUp={() => setDrag(null)}
          onPointerCancel={() => setDrag(null)}
        >
          {url && <image href={url} width={W} height={H} />}
          <polygon className="quad" points={quad.map((p) => `${p.x},${p.y}`).join(' ')} strokeWidth={2 / scale} />
          {split && splitOn && (
            <>
              <line className="split" x1={split[0].x} y1={split[0].y} x2={split[1].x} y2={split[1].y} strokeWidth={2 / scale} strokeDasharray={`${8 / scale} ${6 / scale}`} />
              {split.map((p, i) => (
                <g key={`s${i}`} className="handle split-handle" onPointerDown={(e) => onDown(4 + i, e)} data-split={i}>
                  <circle cx={p.x} cy={p.y} r={r * 2.5} fill="transparent" />
                  <circle cx={p.x} cy={p.y} r={r * 0.8} strokeWidth={2 / scale} />
                </g>
              ))}
            </>
          )}
          {quad.map((p, i) => (
            <g key={i} className="handle" onPointerDown={(e) => onDown(i, e)} data-corner={i}>
              <circle cx={p.x} cy={p.y} r={r * 2.5} fill="transparent" />
              <circle cx={p.x} cy={p.y} r={r} strokeWidth={2 / scale} />
            </g>
          ))}
        </svg>
        <canvas ref={loupeRef} className={loupeRight ? 'loupe right' : 'loupe'} hidden={drag === null} width={LOUPE_PX} height={LOUPE_PX} />
        {busy && <p className="busy">처리 중…</p>}
      </div>
      {(split || initialDewarp !== undefined) && (
        <div className="chips">
          {split && <button className="switch" aria-pressed={splitOn} onClick={() => setSplitOn((v) => !v)} disabled={busy}>두 쪽 나누기</button>}
          {initialDewarp !== undefined && <button className="switch" aria-pressed={dewarp} onClick={() => setDewarp((v) => !v)} disabled={busy}>휜 페이지 펴기</button>}
        </div>
      )}
      <div className="chips" role="radiogroup" aria-label="필터">
        {FILTERS.map((f) => (
          <button key={f.id} role="radio" aria-checked={filter === f.id} onClick={() => setFilter(f.id)} disabled={busy}>
            {f.label}
          </button>
        ))}
      </div>
    </div>
  );
}
