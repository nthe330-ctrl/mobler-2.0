import { menuOptionLabel } from './menuOptions';

/** One pre-ordered item as stored on a booking. Options are RAW menu values, never labels. */
export interface BookingOrderItem {
  name: string;
  quantity: number;
  price: number;
  image?: string;
  size?: string;
  ice?: string;
  sugar?: string;
  note?: string;
  /** Legacy: a sentence pre-joined in the guest's language. Read-only, never written. */
  options?: string;
}

/**
 * The item's options in the READER's language. Legacy orders only carry the pre-joined
 * sentence, which cannot be safely split (a guest note may contain "•"), so it is shown as is.
 */
export function orderItemOptions(
  item: Partial<BookingOrderItem>,
  language: string,
  t: (k: string, f: string) => string
): string {
  if (!item.size && !item.ice && !item.sugar && !item.note) return item.options || '';
  const parts: string[] = [];
  if (item.size) parts.push(`${t('booking.size', 'Kích cỡ')} ${item.size}`);
  if (item.ice) parts.push(menuOptionLabel(item.ice, language));
  if (item.sugar) parts.push(menuOptionLabel(item.sugar, language));
  if (item.note) parts.push(`${t('booking.noteTag', 'Ghi chú')}: ${item.note}`);
  return parts.join(' • ');
}

const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : 0);

/** Trust boundary: keep only known fields from a client-sent order item. */
export function sanitizeOrderItem(raw: any): BookingOrderItem {
  return {
    name: str(raw?.name, 120) || '',
    quantity: Math.max(1, Math.min(99, Math.floor(num(raw?.quantity)) || 1)),
    price: num(raw?.price),
    image: str(raw?.image, 1000),
    size: str(raw?.size, 40),
    ice: str(raw?.ice, 60),
    sugar: str(raw?.sugar, 60),
    note: str(raw?.note, 200),
    options: str(raw?.options, 300)
  };
}
