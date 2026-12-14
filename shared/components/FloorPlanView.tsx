import { useRef } from 'react';
import type { Fixture, FixtureKind, FloorPlan, TableLayout } from '../floorPlan';

/**
 * Draws one floor of a plan as SVG, in grid units (the SVG scales to its box).
 * Edit mode = `onChange` given: items drag and resize with mouse or finger, snapped to the grid.
 * The same component will draw the guest's booking view and the shop's live board.
 */

type Box = { x: number; y: number; w: number; h: number };
export type PlanItemRef = { kind: 'table' | 'fixture'; id: string };

const rectOf = (b: Box) => ({ x: b.x, y: b.y, width: b.w, height: b.h });

const FIXTURE_GLYPH: Record<FixtureKind, string> = { wall: '', door: '🚪', window: '🪟', toilet: 'WC', stairs: '⇅', bar_counter: 'Bar' };

/** What is drawn: a quarter turn swaps width and height. */
const footprint = (b: Box & { rotation: number }): Box =>
  b.rotation === 90 || b.rotation === 270 ? { x: b.x, y: b.y, w: b.h, h: b.w } : b;

export default function FloorPlanView({
  plan, floorId, selected, onSelect, onChange, onChangeStart, tableColor, tableNote, fixtureLabel, className
}: {
  plan: FloorPlan;
  floorId: string;
  selected?: PlanItemRef | null;
  onSelect?: (item: PlanItemRef | null) => void;
  /** Edit mode. Called continuously while dragging with the item's new stored box. */
  onChange?: (item: PlanItemRef, box: Box) => void;
  /** Called once when a drag or resize starts (for undo). */
  onChangeStart?: () => void;
  tableColor?: (tableId: string) => string;
  tableNote?: (tableId: string) => string | undefined;
  fixtureLabel?: (kind: FixtureKind) => string;
  className?: string;
}) {
  const svg = useRef<SVGSVGElement>(null);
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

  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${floor.grid_cols} ${floor.grid_rows}`}
      className={className}
      style={{ touchAction: editing ? 'none' : undefined, userSelect: 'none' }}
      onPointerDown={() => onSelect?.(null)}
      role="img"
      aria-label={floor.name}
    >
      <defs>
        <pattern id={`grid-${floorId}`} width={1} height={1} patternUnits="userSpaceOnUse">
          <path d="M 1 0 L 0 0 0 1" fill="none" stroke="#e5e7eb" strokeWidth={0.04} />
        </pattern>
      </defs>
      <rect width={floor.grid_cols} height={floor.grid_rows} fill={editing ? `url(#grid-${floorId})` : '#fafaf9'} stroke="#d6d3d1" strokeWidth={0.08} />

      {fixtures.map((x: Fixture) => {
        const fp = footprint(x);
        const item = { kind: 'fixture' as const, id: x.id };
        const label = x.label || (fixtureLabel ? fixtureLabel(x.kind) : FIXTURE_GLYPH[x.kind]);
        return (
          <g key={x.id} onPointerDown={e => startDrag(e, item, x, 'move')} style={{ cursor: editing ? 'move' : undefined }}>
            <rect
              {...rectOf(fp)} rx={0.15}
              fill={x.kind === 'wall' ? '#57534e' : '#e7e5e4'}
              stroke={isSel('fixture', x.id) ? '#dc2626' : '#a8a29e'} strokeWidth={isSel('fixture', x.id) ? 0.2 : 0.06}
            />
            {x.kind !== 'wall' && (
              <text x={fp.x + fp.w / 2} y={fp.y + fp.h / 2} fontSize={Math.min(0.9, fp.h * 0.5, fp.w * 0.35)} textAnchor="middle" dominantBaseline="central" fill="#57534e">
                {label}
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
        const fill = t.status === 'archived' ? '#f5f5f4' : tableColor ? tableColor(t.id) : '#fff7ed';
        const stroke = sel ? '#dc2626' : '#c2410c';
        const common = { fill, stroke, strokeWidth: sel ? 0.22 : 0.1, strokeDasharray: t.status === 'archived' ? '0.3 0.2' : undefined };
        const note = tableNote?.(t.id);
        return (
          <g key={t.id} onPointerDown={e => startDrag(e, item, l, 'move')} style={{ cursor: editing || onSelect ? 'pointer' : undefined }} opacity={t.status === 'archived' ? 0.6 : 1}>
            {l.shape === 'round' || l.shape === 'bar_seat'
              ? <ellipse cx={fp.x + fp.w / 2} cy={fp.y + fp.h / 2} rx={fp.w / 2} ry={fp.h / 2} {...common} />
              : <rect {...rectOf(fp)} rx={l.shape === 'sofa' ? 0.8 : 0.3} {...common} />}
            <text x={fp.x + fp.w / 2} y={fp.y + fp.h / 2 - (note ? 0.35 : 0)} fontSize={Math.min(1, fp.h * 0.35, fp.w * 0.3)} fontWeight={700} textAnchor="middle" dominantBaseline="central" fill="#1c1917">
              {t.code}
            </text>
            <text x={fp.x + fp.w / 2} y={fp.y + fp.h / 2 + (note ? 0.55 : 0.75)} fontSize={Math.min(0.6, fp.h * 0.22)} textAnchor="middle" dominantBaseline="central" fill="#78716c">
              {note ?? (t.seats_min === t.seats_max ? `${t.seats_max}` : `${t.seats_min}–${t.seats_max}`)}
            </text>
            {handle(item, l)}
          </g>
        );
      })}
    </svg>
  );
}
