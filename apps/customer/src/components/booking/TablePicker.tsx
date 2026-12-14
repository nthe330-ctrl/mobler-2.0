import { AvailabilityResponse, AvailabilityTable } from '@shared/booking';
import { useLanguage } from '@shared/context/LanguageContext';

/**
 * The shop's real tables, by floor, as the server publishes them.
 * shortcut: a list, not a drawn floor plan — the shared plan view (floor plan tier 2) replaces it.
 */
export default function TablePicker({ availability, selectedId, onSelect, isAvailable, isLight }: {
  availability: AvailabilityResponse | null;
  selectedId?: string;
  onSelect: (table: AvailabilityTable) => void;
  isAvailable: (tableId: string) => boolean;
  isLight: boolean;
}) {
  const { t } = useLanguage();
  if (!availability) return null;
  if (!availability.tables.length) {
    return <p className="text-sm text-slate-500 py-4 text-center">{t('booking.noTablesYet', 'Quán chưa mở bàn để đặt online.')}</p>;
  }
  const floors = [...availability.floors].sort((a, b) => a.sort - b.sort);
  return (
    <div className="flex flex-col gap-3">
      {floors.map(floor => {
        const tables = availability.tables.filter(tb => tb.floor_id === floor.id);
        if (!tables.length) return null;
        return (
          <section key={floor.id}>
            <h4 className={`text-xs font-bold uppercase tracking-widest mb-2 ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>{floor.name}</h4>
            <div className="grid grid-cols-3 gap-2">
              {tables.map(tb => {
                const free = isAvailable(tb.id);
                const selected = tb.id === selectedId;
                return (
                  <button
                    key={tb.id}
                    type="button"
                    disabled={!free}
                    aria-pressed={selected}
                    onClick={() => onSelect(tb)}
                    className={`rounded-xl border p-2 text-left min-h-[56px] transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      selected
                        ? isLight ? 'border-red-600 bg-red-50 ring-2 ring-red-600' : 'border-[#D4AF37] bg-[#201A16] ring-2 ring-[#D4AF37]'
                        : isLight ? 'border-slate-200 bg-white' : 'border-[#3E3023] bg-[#18130F]'
                    }`}
                  >
                    <span className={`block font-bold text-sm ${isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'}`}>{tb.code}</span>
                    <span className="block text-[11px] text-slate-500">
                      {tb.seats_min === tb.seats_max ? tb.seats_max : `${tb.seats_min}–${tb.seats_max}`} {t('booking.seats', 'chỗ')}
                    </span>
                    {!free && <span className="block text-[10px] text-rose-600">{t('booking.occupiedThisHour', 'Đã kín giờ này')}</span>}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
