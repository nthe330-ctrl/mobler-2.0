import { useEffect, useState } from 'react';
import { Lock, LockOpen, Minus, Plus } from 'lucide-react';
import FloorPlanView, { TableTone } from '@shared/components/FloorPlanView';
import type { AvailabilityResponse, AvailabilityTable } from '@shared/booking';
import type { DiningTable } from '@shared/floorPlan';
import { http, shopApi } from '../../services/shopApi';
import { useShopI18n } from '../../i18n/useShopI18n';
import { useApiError } from '../../i18n/apiError';
import { useMoney } from '../../hooks/useMoney';

/**
 * The live table board, drawn as the shop's own floor plan (POS F01–F03).
 * Tap a table: seat a walk-in, open the till, move the party, merge two tables,
 * let them leave, or lock the table. Every change comes back through the live
 * stream as a `table` event, which reloads `tables` and, with it, the parties here.
 */

export type BoardTable = AvailabilityTable & { state: string; upcoming: { time: string }[] };
interface Party {
  id: string; table_ids: string[]; guest_count: number; booking_ids: string[];
  guest_name?: string; open_total: number; order_ids: string[];
}

const TONES: Record<string, TableTone> = {
  available: { fill: '#ecfdf5', stroke: '#10b981', chair: '#d1fae5', text: '#064e3b' },
  reserved: { fill: '#fffbeb', stroke: '#f59e0b', chair: '#fef3c7', text: '#78350f' },
  occupied: { fill: '#e0f2fe', stroke: '#0284c7', chair: '#bae6fd', text: '#0c4a6e' },
  locked: { fill: '#f3f4f6', stroke: '#9ca3af', chair: '#e5e7eb', text: '#6b7280' }
};
const LABEL_KEY: Record<string, string> = {
  available: 'shop.table.available', reserved: 'shop.table.reserved', occupied: 'shop.table.occupied', locked: 'shop.table.locked'
};

type Accepts = { reserved?: boolean; held?: boolean };

export default function TableBoard({ shopId, tables, board, isToday, onOpenTill, onError }: {
  shopId: string;
  tables: AvailabilityResponse | null;
  board: BoardTable[];
  isToday: boolean;
  onOpenTill?: (tableId: string) => void;
  onError: (message: string) => void;
}) {
  const { t, tf } = useShopI18n();
  const apiError = useApiError();
  const { money } = useMoney();
  const [parties, setParties] = useState<Party[]>([]);
  const [floorId, setFloorId] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [guests, setGuests] = useState(2);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  /**
   * The server asked first: the table is held for a booked guest (with the minutes until they
   * are due) or marked "reserved" by hand. Agree resends with the answers given so far.
   */
  const [ask, setAsk] = useState<{ kind: 'seat' | 'move' | 'merge'; code: 'TABLE_HELD' | 'TABLE_RESERVED'; time: string; minutes: number; pending?: boolean; accepted: Accepts } | null>(null);

  // `tables` is reloaded on every live table event; the parties change exactly then.
  useEffect(() => {
    http.get<{ sessions: Party[] }>(`/merchant/shops/${shopId}/sessions`).then(r => setParties(r.sessions)).catch(() => setParties([]));
  }, [shopId, tables]);
  useEffect(() => { setTarget(''); setAsk(null); }, [selectedId]);

  if (!tables || !board.length) return null;
  const floors = [...tables.floors].filter(f => board.some(b => b.floor_id === f.id)).sort((a, b) => a.sort - b.sort);
  const floor = floors.find(f => f.id === floorId) || floors[0];
  const plan = {
    floors: tables.floors,
    tables: board.map(b => ({ ...b, status: 'active' }) as DiningTable),
    layouts: tables.layouts,
    fixtures: tables.fixtures
  };
  const partyAt = (tableId: string) => parties.find(p => p.table_ids.includes(tableId));
  const sel = board.find(b => b.id === selectedId);
  const party = sel ? partyAt(sel.id) : undefined;

  const act = async (fn: () => Promise<unknown>, then?: () => void, onRefused?: (e: any) => boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      then?.();
    } catch (e) {
      if (!onRefused?.(e)) onError(apiError(e));
    } finally {
      setBusy(false);
    }
  };
  const base = `/merchant/shops/${shopId}/sessions`;
  const asked = (kind: 'seat' | 'move' | 'merge', accepted: Accepts) => (e: any) => {
    if (e?.code !== 'TABLE_HELD' && e?.code !== 'TABLE_RESERVED') return false;
    setAsk({ kind, code: e.code, time: e?.data?.detail?.time || '', minutes: Number(e?.data?.detail?.minutes) || 0, pending: e?.data?.detail?.pending === true, accepted });
    return true;
  };
  const flags = (a: Accepts) => ({ ...(a.reserved ? { accept_reserved: true } : {}), ...(a.held ? { accept_held: true } : {}) });
  const seat = (a: Accepts = {}) => sel && act(
    () => http.post(base, { table_id: sel.id, guest_count: guests, ...flags(a) }),
    () => { setAsk(null); onOpenTill?.(sel.id); },
    asked('seat', a)
  );
  const move = (a: Accepts = {}) => party && sel && act(
    () => http.post(`${base}/${party.id}/move`, { from_table_id: sel.id, to_table_id: target, ...flags(a) }),
    () => setAsk(null),
    asked('move', a)
  );
  const agree = () => {
    if (!ask) return;
    const a = { ...ask.accepted, [ask.code === 'TABLE_RESERVED' ? 'reserved' : 'held']: true };
    if (ask.kind === 'seat') seat(a); else if (ask.kind === 'move') move(a); else merge(a);
  };
  // A free table joins the party (ghép bàn); another party's table merges both parties.
  const merge = (a: Accepts = {}) => party && act(
    () => http.post(`${base}/${party.id}/merge`, partyAt(target) ? { session_id: partyAt(target)!.id } : { table_id: target, ...flags(a) }),
    () => setAsk(null),
    asked('merge', a)
  );
  const leave = () => party && act(() => http.post(`${base}/${party.id}/close`, {}));
  const free = () => sel && act(() => shopApi.setTableStatus(shopId, sel.id, 'available'));
  const lock = () => sel && act(() => shopApi.setTableStatus(shopId, sel.id, sel.operational_status === 'locked' ? 'available' : 'locked'));

  const freeTables = board.filter(b => (b.operational_status === 'available' || b.operational_status === 'reserved') && !partyAt(b.id));
  const otherParties = board.filter(b => { const p = partyAt(b.id); return p && p.id !== party?.id; });
  const btn = 'w-full text-xs font-bold py-2 rounded-lg min-h-[40px] disabled:opacity-40';

  return (
    <div className="space-y-2.5">
      {floors.length > 1 && (
        <div role="tablist" className="flex gap-1.5">
          {floors.map(f => (
            <button key={f.id} role="tab" aria-selected={f.id === floor?.id} onClick={() => setFloorId(f.id)}
              className={`flex-1 rounded-xl px-3 min-h-[40px] text-xs font-bold ${f.id === floor?.id ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-700'}`}>
              {f.name}
            </button>
          ))}
        </div>
      )}
      {floor && (
        <div className="rounded-2xl border border-gray-200 bg-white p-2">
          <FloorPlanView
            plan={plan}
            floorId={floor.id}
            selected={selectedId ? { kind: 'table', id: selectedId } : null}
            onSelect={item => setSelectedId(item?.kind === 'table' ? item.id : null)}
            tableTone={id => TONES[board.find(b => b.id === id)?.state || 'available'] || TONES.available}
            tableNote={id => {
              const p = partyAt(id);
              if (p) return `👥 ${p.guest_count || '–'}`;
              const up = board.find(b => b.id === id)?.upcoming[0];
              return up ? `⏰ ${up.time}` : undefined;
            }}
            tableLabel={id => { const b = board.find(x => x.id === id)!; return `${b.code}, ${t(LABEL_KEY[b.state] || LABEL_KEY.available)}`; }}
            className="w-full h-auto"
          />
        </div>
      )}
      <div className="flex flex-wrap gap-3 text-[11px] font-bold text-gray-600">
        {Object.keys(TONES).map(k => (
          <span key={k} className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full" style={{ background: TONES[k].stroke }} />{t(LABEL_KEY[k])}
          </span>
        ))}
      </div>

      {!sel ? (
        <p className="text-[11px] text-gray-500">{t('shop.board.tapTable')}</p>
      ) : (
        <section aria-label={sel.code} className="rounded-2xl border border-gray-200 bg-white p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-black text-sm">{sel.code} · {t(LABEL_KEY[sel.state] || LABEL_KEY.available)}</p>
              <p className="text-[11px] text-gray-500">
                {tf('shop.live.seatsFloor', { seats: sel.seats_max, floor: tables.floors.find(f => f.id === sel.floor_id)?.name || '' })}
              </p>
              {sel.upcoming.length > 0 && (
                <p className="text-[11px] text-gray-500">{tf('shop.live.tableUpcoming', { times: sel.upcoming.map(r => r.time).join(', ') })}</p>
              )}
            </div>
            {!party && isToday && (
              <button onClick={lock} disabled={busy} className="p-2 rounded-lg hover:bg-gray-100 min-h-[40px]"
                aria-label={t(sel.operational_status === 'locked' ? 'shop.live.unlockTable' : 'shop.live.lockTable')}
                title={t(sel.operational_status === 'locked' ? 'shop.live.unlockTable' : 'shop.live.lockTableTitle')}>
                {sel.operational_status === 'locked' ? <LockOpen size={16} /> : <Lock size={16} />}
              </button>
            )}
          </div>

          {party ? (
            <>
              <p className="text-xs">
                {party.guest_name ? `${party.guest_name} · ` : ''}{tf('shop.board.partyGuests', { n: party.guest_count || '–' })}
                {party.table_ids.length > 1 && ` · ${party.table_ids.map(id => board.find(b => b.id === id)?.code || id).join(' + ')}`}
              </p>
              <p className="text-xs font-bold">{tf('shop.board.openTotal', { amount: money(party.open_total) })}</p>
              {onOpenTill && <button onClick={() => onOpenTill(sel.id)} className={`${btn} bg-gray-900 text-white`}>{t('shop.live.openTill')}</button>}
              <div className="grid grid-cols-[1fr_auto_auto] gap-1.5 items-center">
                <select value={target} onChange={e => setTarget(e.target.value)} aria-label={t('shop.board.pickTable')}
                  className="rounded-lg border border-gray-200 px-2 min-h-[40px] text-xs">
                  <option value="">{t('shop.board.pickTable')}</option>
                  {freeTables.length > 0 && <optgroup label={t('shop.board.moveTo')}>{freeTables.map(b => <option key={b.id} value={b.id}>{b.code}</option>)}</optgroup>}
                  {otherParties.length > 0 && <optgroup label={t('shop.board.mergeWith')}>{otherParties.map(b => <option key={b.id} value={b.id}>{b.code}</option>)}</optgroup>}
                </select>
                <button onClick={() => move()} disabled={busy || !freeTables.some(b => b.id === target)} className={`${btn} px-3 bg-gray-100`}>{t('shop.board.move')}</button>
                <button onClick={() => merge()} disabled={busy || !target} className={`${btn} px-3 bg-gray-100`}>{t('shop.board.merge')}</button>
              </div>
              <button onClick={leave} disabled={busy} className={`${btn} border border-gray-200`}>{t('shop.board.leave')}</button>
            </>
          ) : sel.operational_status === 'occupied' ? (
            // Marked occupied without a party (by hand, or before sessions existed): free it before seating anyone.
            <button onClick={free} disabled={busy} className={`${btn} border border-gray-200`}>{t('shop.live.tableFreeNow')}</button>
          ) : isToday && sel.operational_status !== 'locked' ? (
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-gray-600">{t('shop.board.guests')}</span>
              <button aria-label="-" onClick={() => setGuests(g => Math.max(1, g - 1))} className="rounded-lg bg-gray-100 p-2"><Minus size={14} /></button>
              <span className="w-6 text-center font-bold" aria-live="polite">{guests}</span>
              <button aria-label="+" onClick={() => setGuests(g => Math.min(99, g + 1))} className="rounded-lg bg-gray-100 p-2"><Plus size={14} /></button>
              <button onClick={() => seat()} disabled={busy} className={`${btn} flex-1 bg-gray-900 text-white`}>
                {t('shop.live.tableWalkIn')}
              </button>
            </div>
          ) : null}
          {ask && (
            <div role="alertdialog" className="rounded-lg border border-amber-300 bg-amber-50 p-2 space-y-2">
              <p className="text-[11px] font-bold text-amber-800">
                {ask.code === 'TABLE_RESERVED'
                  ? t('shop.error.TABLE_RESERVED')
                  : tf(ask.pending ? 'shop.board.heldConfirmPending' : ask.minutes >= 0 ? 'shop.board.heldConfirm' : 'shop.board.heldConfirmLate', { time: ask.time, minutes: Math.abs(ask.minutes) })}
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button onClick={agree} disabled={busy} className={`${btn} bg-gray-900 text-white`}>{t('shop.board.agree')}</button>
                <button onClick={() => setAsk(null)} disabled={busy} className={`${btn} border border-gray-200`}>{t('shop.board.keepTable')}</button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
