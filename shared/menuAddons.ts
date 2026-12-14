/**
 * Paid extras on a menu item (F05), e.g. "Topping": Trân châu +5.000, Kem cheese +8.000, pick 0–3.
 * Optional: an item with no groups is sold exactly as before. Sizes stay where they are
 * (a size carries the item's full price at that size).
 */
export interface AddonOption { id: string; name: string; price: number }
export interface AddonGroup {
  id: string;
  name: string;
  /** 0 = may skip the group; 1 or more = must pick at least that many. */
  min: number;
  max: number;
  options: AddonOption[];
}
/** Stored on the order line: what was picked, at the price of that moment. */
export interface ChosenAddon { group: string; name: string; price: number }

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const money = (v: unknown) => Math.round(Math.min(100_000_000, Math.max(0, Number(v) || 0)));

/** "Trà sữa (L)" + extras → "Trà sữa (L) + Trân châu + Kem cheese": the line name every screen already shows. */
export const nameWithAddons = (name: string, addons: ChosenAddon[]) => [name, ...addons.map(a => a.name)].join(' + ');

/** Trust boundary for the shop's menu editor. Ids are kept when unique, so a guest's pick never lands on another option. */
export function sanitizeAddonGroups(raw: unknown): AddonGroup[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const id = (v: unknown, fallback: string) => {
    let x = text(v, 40);
    if (!x || seen.has(x)) x = fallback;
    while (seen.has(x)) x += '_';
    seen.add(x);
    return x;
  };
  return raw.slice(0, 10).map((g: any, gi: number) => {
    const options = (Array.isArray(g?.options) ? g.options.slice(0, 20) : [])
      .map((o: any, oi: number) => ({ id: id(o?.id, `ao-${gi + 1}-${oi + 1}`), name: text(o?.name, 80), price: money(o?.price) }))
      .filter((o: AddonOption) => o.name);
    const max = Math.max(1, Math.min(options.length, Math.floor(Number(g?.max)) || options.length));
    const min = Math.max(0, Math.min(max, Math.floor(Number(g?.min)) || 0));
    return { id: id(g?.id, `ag-${gi + 1}`), name: text(g?.name, 80), min, max, options };
  }).filter(g => g.name && g.options.length > 0);
}

/**
 * The guest's picks (option ids) checked against the item's groups: known options only, no
 * repeats, every group within its min–max. Null when anything is off; the caller refuses.
 */
export function pickAddons(groups: AddonGroup[] | undefined, chosen: unknown): { addons: ChosenAddon[]; extra: number } | null {
  const ids = chosen == null ? [] : Array.isArray(chosen) ? chosen : null;
  if (!ids || ids.some(x => typeof x !== 'string') || new Set(ids).size !== ids.length) return null;
  const addons: ChosenAddon[] = [];
  for (const g of groups || []) {
    const picked = g.options.filter(o => ids.includes(o.id));
    if (picked.length < g.min || picked.length > g.max) return null;
    addons.push(...picked.map(o => ({ group: g.name, name: o.name, price: o.price })));
  }
  if (addons.length !== ids.length) return null;
  return { addons, extra: addons.reduce((t, a) => t + a.price, 0) };
}
