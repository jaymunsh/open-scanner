import { useEffect, useRef, useState } from 'react';
import type { Point, Quad } from '../scan/detect';
import { FILTERS, type Filter } from '../scan/enhance';
import { toCanvas } from '../utils/image';

type Props = {
  image: HTMLCanvasElement; // 원본 해상도
  quad: Quad;
  filter: Filter;
  cancelLabel: string;
  onCancel: () => void;
  onConfirm: (quad: Quad, filter: Filter) => Promise<void>;
};

const HANDLE_PX = 12; // 화면에서 보이는 모서리 점 반지름
const LOUPE_PX = 120;

/** 찍은 사진 위에서 네 모서리를 손으로 끌어 맞추고 필터를 고른다. */
export function Editor({ image, quad: initial, filter: initialFilter, cancelLabel, onCancel, onConfirm }: Props) {
  const [quad, setQuad] = useState<Quad>(initial);
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [scale, setScale] = useState(1); // 화면 px / 원본 px
  const [drag, setDrag] = useState<number | null>(null);
  const [loupeRight, setLoupeRight] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const loupeRef = useRef<HTMLCanvasElement>(null);
  const display = useRef<HTMLCanvasElement | null>(null);
  const W = image.width, H = image.height;

  // 화면 표시용으로 줄인 사본 (확대경도 이것을 쓴다)
  useEffect(() => {
    const c = toCanvas(image, W, H, 1600);
    display.current = c;
    let u: string | null = null;
    c.toBlob((b) => { if (b) setUrl((u = URL.createObjectURL(b))); }, 'image/jpeg', 0.85);
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [image, W, H]);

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
    if (!c || !d) return;
    setLoupeRight(p.x < W / 2); // 손가락·모서리를 가리지 않게 반대쪽에 띄운다
    const g = c.getContext('2d')!;
    const k = d.width / W;
    const zoom = 3 * scale / k; // 화면 대비 3배
    const half = LOUPE_PX / 2 / zoom;
    c.width = c.height = LOUPE_PX;
    g.fillStyle = '#000'; g.fillRect(0, 0, LOUPE_PX, LOUPE_PX);
    g.drawImage(d, p.x * k - half, p.y * k - half, half * 2, half * 2, 0, 0, LOUPE_PX, LOUPE_PX);
    g.strokeStyle = '#2ecc71'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(LOUPE_PX / 2, 0); g.lineTo(LOUPE_PX / 2, LOUPE_PX);
    g.moveTo(0, LOUPE_PX / 2); g.lineTo(LOUPE_PX, LOUPE_PX / 2); g.stroke();
  }

  function onDown(i: number, e: React.PointerEvent) {
    svgRef.current!.setPointerCapture(e.pointerId);
    setDrag(i);
    drawLoupe(quad[i]);
  }
  function onMove(e: React.PointerEvent) {
    if (drag === null) return;
    const p = toImage(e);
    setQuad((q) => q.map((v, i) => (i === drag ? p : v)) as Quad);
    drawLoupe(p);
  }

  async function confirm() {
    setBusy(true);
    // 무거운 처리 전에 '처리 중' 화면을 먼저 그린다.
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    try { await onConfirm(quad, filter); } finally { setBusy(false); }
  }

  const r = HANDLE_PX / scale;
  return (
    <div className="editor" role="dialog" aria-label="모서리 맞추기">
      <header className="app-header">
        <button className="text-btn" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
        <span className="header-title">모서리 맞추기</span>
        <button className="text-btn primary" onClick={confirm} disabled={busy}>확인</button>
      </header>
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
