import { useId, useRef } from 'react';
import type { Fixture, FixtureKind, FloorPlan, TableLayout } from '../floorPlan';

/**
 * Draws one floor of a plan as SVG, in grid units (the SVG scales to its box).
 * Edit mode = `onChange` given: items drag and resize with mouse or finger, snapped to the grid.
 * The same component draws the guest's booking view (and, with walk-ins, the shop's live board).
 * Its look follows the old hand-drawn plan: chairs around each table, coloured fixture tiles, a dotted floor.
 */

type Box = { x: number; y: number; w: number; h: number };
export type PlanItemRef = { kind: 'table' | 'fixture'; id: string };
/** Colours of one table: its top, its edge, the chairs around it, and the writing on it. */
export type TableTone = { fill: string; stroke: string; chair: string; text: string };

const rectOf = (b: Box) => ({ x: b.x, y: b.y, width: b.w, height: b.h });

const FIXTURE_GLYPH: Record<FixtureKind, string> = { wall: '', door: '🚪', window: '🪟', toilet: '🚻', stairs: '🪜', bar_counter: '☕' };
/** [fill, edge] in light mode, then in dark mode. */
const FIXTURE_TONE: Record<FixtureKind, [string, string, string, string]> = {
  wall: ['#57534e', '#44403c', '#78716c', '#a8a29e'],
  door: ['#ecfdf5', '#6ee7b7', '#052e16', '#166534'],
  window: ['#e0f2fe', '#7dd3fc', '#082f49', '#075985'],
  toilet: ['#f5f5f4', '#a8a29e', '#1D1712', '#3D2E22'],
  stairs: ['#f5f3ff', '#c4b5fd', '#2e1065', '#6b21a8'],
  bar_counter: ['#fef3c7', '#f59e0b', '#261C14', '#4E3928']
};
const WOOD: TableTone = { fill: '#fff7ed', stroke: '#c2410c', chair: '#fed7aa', text: '#1c1917' };

/** What is drawn: a quarter turn swaps width and height. */
const footprint = (b: Box & { rotation: number }): Box =>
  b.rotation === 90 || b.rotation === 270 ? { x: b.x, y: b.y, w: b.h, h: b.w } : b;

/** Chair margin inside a table's box: the box holds table + chairs, so neighbours never overlap. */
const M = 0.8;
type Seat = { x: number; y: number; rot: number };

/** shortcut: draws at most what fits (seat count is still written on the table), enlarge the box for more. */
/** Where `n` chairs go around a table filling `fp`, and the table top left in the middle. */
export function seating(shape: string, fp: Box, n: number): { top: Box; seats: Seat[] } {
  const seats: Seat[] = [];
  if (shape === 'bar_seat' || fp.w < 2.2 || fp.h < 2.2) return { top: fp, seats };
  n = Math.min(Math.max(n, 1), 16);
  if (shape === 'sofa') return { top: { x: fp.x + M, y: fp.y + M, w: fp.w - 2 * M, h: fp.h - M - 0.15 }, seats };
  if (shape === 'round') {
    const cx = fp.x + fp.w / 2, cy = fp.y + fp.h / 2, rx = fp.w / 2 - M / 2, ry = fp.h / 2 - M / 2;
    for (let i = 0; i < n; i++) {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      seats.push({ x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a), rot: (a * 180) / Math.PI + 90 });
    }
    return { top: { x: fp.x + M, y: fp.y + M, w: fp.w - 2 * M, h: fp.h - 2 * M }, seats };
  }
  // square / rect: chairs along the two long sides, what does not fit at the two ends.
  const across = fp.w >= fp.h;
  const long = across ? fp.w : fp.h;
  const perSide = Math.max(1, Math.floor((long - 2 * M) / 1.2));
  const a = Math.min(Math.ceil(n / 2), perSide), b = Math.min(n - a, perSide), ends = Math.min(n - a - b, 2);
  const side = (count: number, at: number, rot: number) => {
    for (let i = 0; i < count; i++) {
      const p = (across ? fp.x : fp.y) + M + ((long - 2 * M) * (i + 0.5)) / count;
      seats.push(across ? { x: p, y: at, rot } : { x: at, y: p, rot });
    }
  };
  side(a, across ? fp.y + M / 2 : fp.x + M / 2, across ? 0 : 270);
  side(b, across ? fp.y + fp.h - M / 2 : fp.x + fp.w - M / 2, across ? 180 : 90);
  const mid = across ? fp.y + fp.h / 2 : fp.x + fp.w / 2;
  if (ends > 0) seats.push(across ? { x: fp.x + M / 2, y: mid, rot: 270 } : { x: mid, y: fp.y + M / 2, rot: 0 });
  if (ends > 1) seats.push(across ? { x: fp.x + fp.w - M / 2, y: mid, rot: 90 } : { x: mid, y: fp.y + fp.h - M / 2, rot: 180 });
  // The table top reaches the edge on a side with no chairs.
  const inset = (has: boolean) => (has ? M : 0.15);
  const [l, r, t, btm] = across ? [ends > 0, ends > 1, a > 0, b > 0] : [a > 0, b > 0, ends > 0, ends > 1];
  return { top: { x: fp.x + inset(l), y: fp.y + inset(t), w: fp.w - inset(l) - inset(r), h: fp.h - inset(t) - inset(btm) }, seats };
}

export default function FloorPlanView({
  plan, floorId, selected, onSelect, onChange, onChangeStart, tableTone, tableNote, tableLabel, fixtureLabel, dark, className
}: {
  plan: FloorPlan;
  floorId: string;
  selected?: PlanItemRef | null;
  onSelect?: (item: PlanItemRef | null) => void;
  /** Edit mode. Called continuously while dragging with the item's new stored box. */
  onChange?: (item: PlanItemRef, box: Box) => void;
  /** Called once when a drag or resize starts (for undo). */
  onChangeStart?: () => void;
  tableTone?: (tableId: string) => TableTone;
  tableNote?: (tableId: string) => string | undefined;
  /** What a screen reader says for a table, e.g. "T3, 4 seats, available". */
  tableLabel?: (tableId: string) => string;
  fixtureLabel?: (kind: FixtureKind) => string;
  dark?: boolean;
  className?: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const patternId = `grid-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  const floor = plan.floors.find(f => f.id === floorId);
  if (!floor) return null;
  const editing = !!onChange;

  const toGrid = (e: { clientX: number; clientY: number }) => {
    const s = svg.current!;
    const p = s.createSVGPoint();
    p.x = e.clientX; p.y = e.clientY;
    return p.matrixTransform(s.getScreenCTM()!.inverse());
  };

  /** Drag (mode 'move') or resize from the bottom-right corner (mode 'resize'). */
  const startDrag = (e: React.PointerEvent, item: PlanItemRef, stored: Box & { rotation: number }, mode: 'move' | 'resize') => {
    e.stopPropagation();
    onSelect?.(item);
    if (!editing) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const start = toGrid(e);
    const fp = footprint(stored);
    const swapped = fp.w !== stored.w || fp.h !== stored.h;
    onChangeStart?.();
    const move = (ev: PointerEvent) => {
      const p = toGrid(ev);
      const dx = Math.round(p.x - start.x), dy = Math.round(p.y - start.y);
      if (mode === 'move') {
        const x = Math.min(Math.max(0, fp.x + dx), Math.max(0, floor.grid_cols - fp.w));
        const y = Math.min(Math.max(0, fp.y + dy), Math.max(0, floor.grid_rows - fp.h));
        onChange!(item, { x, y, w: stored.w, h: stored.h });
      } else {
        const w = Math.min(Math.max(1, fp.w + dx), floor.grid_cols - fp.x);
        const h = Math.min(Math.max(1, fp.h + dy), floor.grid_rows - fp.y);
        onChange!(item, swapped ? { x: stored.x, y: stored.y, w: h, h: w } : { x: stored.x, y: stored.y, w, h });
      }
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const isSel = (kind: PlanItemRef['kind'], id: string) => selected?.kind === kind && selected.id === id;
  const handle = (item: PlanItemRef, stored: Box & { rotation: number }) => {
    const fp = footprint(stored);
    return editing && isSel(item.kind, item.id) ? (
      <g>
        {/* Invisible, finger-sized grab area around the small visible corner. */}
        <rect
          x={fp.x + fp.w - 1.4} y={fp.y + fp.h - 1.4} width={2.8} height={2.8} fill="transparent"
          style={{ cursor: 'nwse-resize' }} onPointerDown={e => startDrag(e, item, stored, 'resize')}
        />
        <rect
          x={fp.x + fp.w - 0.6} y={fp.y + fp.h - 0.6} width={1.2} height={1.2} rx={0.2}
          className="fill-white stroke-red-600" strokeWidth={0.15} style={{ cursor: 'nwse-resize' }}
          onPointerDown={e => startDrag(e, item, stored, 'resize')}
        />
      </g>
    ) : null;
  };

  const tables = plan.tables.filter(t => t.floor_id === floorId);
  const layoutOf = new Map<string, TableLayout>(plan.layouts.map(l => [l.table_id, l]));
  const fixtures = plan.fixtures.filter(x => x.floor_id === floorId);
  const W = floor.grid_cols, H = floor.grid_rows;

  return (
    <svg
      ref={svg}
      viewBox={`-0.2 -0.2 ${W + 0.4} ${H + 0.4}`}
      className={className}
      style={{ touchAction: editing ? 'none' : undefined, userSelect: 'none' }}
      onPointerDown={() => onSelect?.(null)}
      role={onSelect && !editing ? 'group' : 'img'}
      aria-label={floor.name}
    >
      <defs>
        <pattern id={patternId} width={1} height={1} patternUnits="userSpaceOnUse">
          {editing
            ? <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#e5e7eb" strokeWidth={0.04} />
            : <circle cx={0.5} cy={0.5} r={0.07} fill={dark ? '#2E251E' : '#E2DCD5'} />}
        </pattern>
      </defs>
      <rect width={W} height={H} rx={0.5} fill={dark ? '#15110E' : editing ? '#ffffff' : '#F9F7F5'} stroke={dark ? '#2C231B' : '#d6d3d1'} strokeWidth={0.1} />
      <rect width={W} height={H} rx={0.5} fill={`url(#${patternId})`} />

      {fixtures.map((x: Fixture) => {
        const fp = footprint(x);
        const item = { kind: 'fixture' as const, id: x.id };
        const label = x.label || (fixtureLabel ? fixtureLabel(x.kind) : '');
        const glyph = FIXTURE_GLYPH[x.kind];
        const text = glyph && fp.w >= 3 && fp.h >= 1 ? `${glyph} ${label}`.trim() : glyph || label;
        const [fill, edge] = dark ? FIXTURE_TONE[x.kind].slice(2) : FIXTURE_TONE[x.kind];
        return (
          <g key={x.id} onPointerDown={e => startDrag(e, item, x, 'move')} style={{ cursor: editing ? 'move' : undefined }}>
            <rect
              {...rectOf(fp)} rx={x.kind === 'wall' ? 0.1 : 0.35} fill={fill}
              stroke={isSel('fixture', x.id) ? '#dc2626' : edge} strokeWidth={isSel('fixture', x.id) ? 0.2 : 0.08}
            />
            {x.kind !== 'wall' && (
              <text
                x={fp.x + fp.w / 2} y={fp.y + fp.h / 2} fontWeight={700} textAnchor="middle" dominantBaseline="central"
                fontSize={Math.min(0.85, fp.h * 0.55, (fp.w / Math.max(2, [...text].length)) * 1.7)} fill={dark ? '#EBE3DB' : '#44403c'}
              >
                {text}
              </text>
            )}
            {handle(item, x)}
          </g>
        );
      })}

      {tables.map(t => {
        const l = layoutOf.get(t.id);
        if (!l) return null;
        const fp = footprint(l);
        const item = { kind: 'table' as const, id: t.id };
        const sel = isSel('table', t.id);
        const archived = t.status === 'archived';
        const tone = archived ? { ...WOOD, fill: '#f5f5f4', chair: '#e7e5e4' } : tableTone ? tableTone(t.id) : WOOD;
        const { top, seats } = seating(l.shape, fp, t.seats_max);
        const edge = { stroke: sel && editing ? '#dc2626' : tone.stroke, strokeWidth: sel ? 0.22 : 0.1, strokeDasharray: archived ? '0.3 0.2' : undefined };
        const note = tableNote?.(t.id);
        const cx = top.x + top.w / 2, cy = top.y + top.h / 2;
        const fs = Math.min(1, top.h * 0.34, top.w * 0.28);
        const seatsText = t.seats_min === t.seats_max ? `${t.seats_max}` : `${t.seats_min}–${t.seats_max}`;
        const guestMode = !!onSelect && !editing;
        return (
          <g
            key={t.id}
            onPointerDown={e => startDrag(e, item, l, 'move')}
            style={{ cursor: editing || onSelect ? 'pointer' : undefined }}
            opacity={archived ? 0.6 : 1}
            {...(guestMode ? {
              role: 'button', tabIndex: 0, 'aria-pressed': sel, 'aria-label': tableLabel?.(t.id) ?? t.code,
              onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect!(item); } }
            } : {})}
          >
            {/* The whole box, chairs included, is one tap target. */}
            <rect {...rectOf(fp)} fill="transparent" />
            {l.shape === 'sofa' && (
              <path
                d={`M ${fp.x} ${fp.y + fp.h} V ${fp.y + 0.4} Q ${fp.x} ${fp.y} ${fp.x + 0.4} ${fp.y} H ${fp.x + fp.w - 0.4} Q ${fp.x + fp.w} ${fp.y} ${fp.x + fp.w} ${fp.y + 0.4} V ${fp.y + fp.h} H ${fp.x + fp.w - M + 0.1} V ${fp.y + M - 0.1} H ${fp.x + M - 0.1} V ${fp.y + fp.h} Z`}
                fill={tone.chair} stroke={tone.stroke} strokeWidth={0.08}
              />
            )}
            {seats.map((c, i) => (
              <rect
                key={i} x={c.x - 0.5} y={c.y - 0.28} width={1} height={0.56} rx={0.22}
                transform={`rotate(${c.rot} ${c.x} ${c.y})`} fill={tone.chair} stroke={tone.stroke} strokeWidth={0.06}
              />
            ))}
            {l.shape === 'round' || l.shape === 'bar_seat'
              ? <ellipse cx={cx} cy={cy} rx={top.w / 2} ry={top.h / 2} fill={tone.fill} {...edge} />
              : <rect {...rectOf(top)} rx={l.shape === 'sofa' ? 0.5 : 0.3} fill={tone.fill} {...edge} />}
            <text x={cx} y={cy - fs * 0.4} fontSize={fs} fontWeight={800} textAnchor="middle" dominantBaseline="central" fill={tone.text}>
              {t.code}
            </text>
            <text x={cx} y={cy + fs * 0.6} fontSize={fs * 0.62} fontWeight={600} textAnchor="middle" dominantBaseline="central" fill={tone.text} opacity={0.8}>
              {note ?? `👤 ${seatsText}${t.power?.length ? ' ⚡' : ''}${t.zone_tags?.includes('wheelchair') ? ' ♿' : ''}`}
            </text>
            {sel && guestMode && (
              <g>
                <circle cx={top.x + top.w - 0.1} cy={top.y + 0.1} r={0.55} fill={dark ? '#D4AF37' : '#16a34a'} stroke="#fff" strokeWidth={0.1} />
                <path d={`M ${top.x + top.w - 0.36} ${top.y + 0.12} l 0.2 0.2 l 0.34 -0.4`} fill="none" stroke="#fff" strokeWidth={0.14} strokeLinecap="round" strokeLinejoin="round" />
              </g>
            )}
            {handle(item, l)}
          </g>
        );
      })}
    </svg>
  );
}
