import { useEffect, useState } from 'react';
import { Armchair } from 'lucide-react';
import { AvailabilityResponse, AvailabilityTable } from '@shared/booking';
import { useLanguage } from '@shared/context/LanguageContext';
import FloorPlanView, { TableTone } from '@shared/components/FloorPlanView';
import type { DiningTable } from '@shared/floorPlan';

/**
 * The shop's real floor plan, one floor at a time, in the look of the old hand-drawn plan:
 * green = free, rose = taken at this hour, burgundy (gold in dark mode) = the guest's pick.
 * Tables are keyboard-focusable buttons inside the drawing.
 */
const TONES: Record<'light' | 'dark', Record<'free' | 'busy' | 'picked', TableTone>> = {
  light: {
    free: { fill: '#ecfdf5', stroke: '#10b981', chair: '#d1fae5', text: '#064e3b' },
    busy: { fill: '#fff1f2', stroke: '#fda4af', chair: '#ffe4e6', text: '#e11d48' },
    picked: { fill: '#800020', stroke: '#dc2626', chair: '#f3c5cf', text: '#ffffff' }
  },
  dark: {
    free: { fill: '#1E2619', stroke: '#4B6845', chair: '#1E251A', text: '#86B47C' },
    busy: { fill: '#2A1717', stroke: '#5E2E2E', chair: '#2A1717', text: '#B05B5B' },
    picked: { fill: '#8B6E4E', stroke: '#D4AF37', chair: '#D4AF37', text: '#ffffff' }
  }
};

export default function TablePicker({ availability, selectedId, onSelect, isAvailable, isLight }: {
  availability: AvailabilityResponse | null;
  selectedId?: string;
  onSelect: (table: AvailabilityTable) => void;
  isAvailable: (tableId: string) => boolean;
  isLight: boolean;
}) {
  const { t } = useLanguage();
  const floors = availability
    ? [...availability.floors].filter(f => availability.tables.some(tb => tb.floor_id === f.id)).sort((a, b) => a.sort - b.sort)
    : [];
  const selectedFloor = availability?.tables.find(tb => tb.id === selectedId)?.floor_id;
  const [floorId, setFloorId] = useState<string | undefined>(selectedFloor);
  useEffect(() => { if (selectedFloor) setFloorId(selectedFloor); }, [selectedFloor]);

  if (!availability) return null;
  if (!availability.tables.length) {
    return <p className="text-sm text-slate-500 py-4 text-center">{t('booking.noTablesYet', 'Quán chưa mở bàn để đặt online.')}</p>;
  }
  const floor = floors.find(f => f.id === floorId) || floors[0];
  const plan = {
    floors: availability.floors,
    tables: availability.tables.map(tb => ({ ...tb, status: 'active' }) as DiningTable),
    layouts: availability.layouts,
    fixtures: availability.fixtures
  };
  const tones = TONES[isLight ? 'light' : 'dark'];
  const stateOf = (id: string) => (id === selectedId ? 'picked' : isAvailable(id) ? 'free' : 'busy');
  const pick = (id: string) => {
    const tb = availability.tables.find(x => x.id === id);
    if (tb && isAvailable(id)) onSelect(tb);
  };
  const seatsOf = (tb: AvailabilityTable) => (tb.seats_min === tb.seats_max ? `${tb.seats_max}` : `${tb.seats_min}–${tb.seats_max}`);
  const stateText = { free: t('booking.legendEmpty', 'Trống'), busy: t('booking.legendOccupied', 'Đã kín'), picked: t('booking.legendSelecting', 'Đang chọn') };
  const accent = isLight ? 'text-[#800020]' : 'text-[#D4AF37]';
  // Published plans always lay out every table; this only catches a plan from before layouts existed.
  const unplaced = availability.tables.filter(tb => tb.floor_id === floor?.id && !availability.layouts.some(l => l.table_id === tb.id));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h3 className={`font-bold text-sm flex items-center gap-1.5 ${isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'}`}>
            <Armchair size={16} className={accent} />
            {t('booking.floorPlanTitle', 'Sơ đồ không gian quán')}
          </h3>
          <p className="text-[11px] text-slate-500">{t('booking.floorPlanSub', 'Chạm vào bàn để chọn')}</p>
        </div>
        <div className="flex items-center gap-3 text-[10px] font-bold">
          {(['free', 'busy', 'picked'] as const).map(k => (
            <span key={k} className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full border" style={{ background: tones[k].stroke, borderColor: tones[k].stroke }} />
              <span className={k === 'picked' ? `${accent} font-black` : isLight ? 'text-slate-600' : 'text-stone-400'}>{stateText[k]}</span>
            </span>
          ))}
        </div>
      </div>

      {floors.length > 1 && (
        <div role="tablist" className={`w-full max-w-md mx-auto p-1 rounded-2xl border flex items-center gap-1.5 shadow-sm ${
          isLight ? 'bg-stone-100/90 border-stone-300' : 'bg-[#18120E]/95 border-[#3E3023]'
        }`}>
          {floors.map(f => {
            const active = f.id === floor?.id;
            return (
              <button
                key={f.id} type="button" role="tab" aria-selected={active} onClick={() => setFloorId(f.id)}
                className={`flex-1 min-h-[44px] py-2 px-3 rounded-xl text-xs sm:text-sm font-extrabold transition-all flex items-center justify-center gap-1.5 ${
                  active
                    ? isLight ? 'bg-gradient-to-r from-[#800020] to-[#68001A] text-white shadow-md' : 'bg-gradient-to-r from-[#B88645] to-[#8B6E4E] text-white shadow-md'
                    : isLight ? 'text-stone-600 hover:bg-stone-200/60' : 'text-stone-400 hover:bg-[#251D17]'
                }`}
              >
                {f.name}
                {selectedFloor === f.id && <span className="w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-emerald-500" />}
              </button>
            );
          })}
        </div>
      )}

      {floor && (
        <div className={`rounded-2xl border p-2 sm:p-3 shadow-sm ${
          isLight ? 'bg-white border-red-200/90' : 'bg-gradient-to-b from-[#201A16] to-[#14100D] border-[#4A3B2C]'
        }`}>
          <FloorPlanView
            plan={plan}
            floorId={floor.id}
            dark={!isLight}
            selected={selectedId ? { kind: 'table', id: selectedId } : null}
            onSelect={item => item?.kind === 'table' && pick(item.id)}
            tableTone={id => tones[stateOf(id)]}
            tableLabel={id => {
              const tb = availability.tables.find(x => x.id === id)!;
              return `${tb.code}, ${seatsOf(tb)} ${t('booking.seats', 'chỗ')}, ${stateText[stateOf(id)]}`;
            }}
            className="w-full h-auto max-h-[60vh] mx-auto"
          />
          {unplaced.length > 0 && (
            <div className="grid grid-cols-3 gap-2 mt-2">
              {unplaced.map(tb => (
                <button
                  key={tb.id} type="button" disabled={!isAvailable(tb.id)} aria-pressed={tb.id === selectedId} onClick={() => pick(tb.id)}
                  className="rounded-xl border p-2 text-left min-h-[44px] text-sm font-bold disabled:opacity-40"
                  style={{ background: tones[stateOf(tb.id)].fill, borderColor: tones[stateOf(tb.id)].stroke, color: tones[stateOf(tb.id)].text }}
                >
                  {tb.code} · {seatsOf(tb)} {t('booking.seats', 'chỗ')}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
