import { menuOptionLabel } from './menuOptions';

/** One pre-ordered item as stored on a booking. Options are RAW menu values, never labels. */
export interface BookingOrderItem {
  /** The menu item; the server prices the line from it. */
  id?: string;
  name: string;
  quantity: number;
  price: number;
  image?: string;
  size?: string;
  ice?: string;
  sugar?: string;
  /** Paid extras by name (F05); the price above already includes them. */
  addons?: string[];
  note?: string;
  /** Legacy: a sentence pre-joined in the guest's language. Read-only, never written. */
  options?: string;
}

/**
 * The item's options in the READER's language. Legacy orders only carry the pre-joined
 * sentence, which cannot be safely split (a guest note may contain "•"), so it is shown as is.
 */
export function orderItemOptions(
  item: Omit<Partial<BookingOrderItem>, 'addons'> & { addons?: (string | { name: string })[] },
  language: string,
  t: (k: string, f: string) => string
): string {
  if (!item.size && !item.ice && !item.sugar && !item.note && !item.addons?.length) return item.options || '';
  const parts: string[] = [];
  if (item.size) parts.push(`${t('booking.size', 'Kích cỡ')} ${item.size}`);
  if (item.ice) parts.push(menuOptionLabel(item.ice, language));
  if (item.sugar) parts.push(menuOptionLabel(item.sugar, language));
  for (const a of item.addons || []) parts.push(`+ ${typeof a === 'string' ? a : a.name}`);
  if (item.note) parts.push(`${t('booking.noteTag', 'Ghi chú')}: ${item.note}`);
  return parts.join(' • ');
}

const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);

/** Trust boundary: keep only known fields from a client-sent order item. */
export function sanitizeOrderItem(raw: any): BookingOrderItem {
  return {
    id: str(raw?.id, 60),
    name: str(raw?.name, 120) || '',
    quantity: Math.max(1, Math.min(99, Math.floor(num(raw?.quantity)) || 1)),
    price: num(raw?.price),
    image: str(raw?.image, 1000),
    size: str(raw?.size, 40),
    ice: str(raw?.ice, 60),
    sugar: str(raw?.sugar, 60),
    note: str(raw?.note, 200),
    addons: Array.isArray(raw?.addons) ? raw.addons.slice(0, 20).map((a: unknown) => str(a, 80)).filter((a: unknown): a is string => !!a) : undefined,
    options: str(raw?.options, 300)
  };
}
