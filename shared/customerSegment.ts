/**
 * One vocabulary for "what kind of customer is this at this shop", used by the shop app,
 * the customer app and the backend alike.
 *
 * There were two, and nothing joined them. The shop targeted vouchers at
 * `new_customers | regular | vip_members | top_spenders`, while the backend computed a
 * customer's standing at a shop as `new | regular | vip | soulmate` (shopLoyalty.ts). The
 * two sets never met, so `targetAudiences` was written to the database and read back by
 * nobody: a voucher "for VIPs only" was in practice a voucher for whoever had the code.
 *
 * The shop's four keys are the canonical names, because they are the ones a shop actually
 * picks from when it creates a voucher. The loyalty ladder maps onto them rung for rung.
 */

import { ShopLoyalty, ShopTitleId } from './shopLoyalty';

export type CustomerSegmentKey = 'new_customers' | 'regular' | 'vip_members' | 'top_spenders';

/** Lowest to highest. Order matters: the UI lists them in it. */
export const ALL_CUSTOMER_SEGMENTS: CustomerSegmentKey[] = [
  'new_customers',
  'regular',
  'vip_members',
  'top_spenders'
];

/**
 * The loyalty ladder, rung for rung.
 *
 * NOTE ON `top_spenders`: the name says money, the rule counts visits. Nothing in the
 * system totals what a customer has spent at a shop — `getShopLoyalty` is built from
 * completed visits and reviews, and no per-customer spend is computed anywhere. So the top
 * segment is earned the only way it currently can be: by reaching the top loyalty title.
 * The shop-facing description was rewritten to say so rather than promise a spend ranking
 * that does not exist. If real spend is added later, this is the one place to change.
 */
export const SEGMENT_OF_SHOP_TITLE: Record<ShopTitleId, CustomerSegmentKey> = {
  new: 'new_customers',
  regular: 'regular',
  vip: 'vip_members',
  soulmate: 'top_spenders'
};

/**
 * Which segment a customer is in at one shop.
 *
 * `undefined` is the first-timer, and it is not an edge case: `getShopLoyalty` only returns
 * shops where the customer has at least one COMPLETED visit, so somebody booking a shop for
 * the very first time has no entry at all. They are exactly who a "new customers" voucher
 * is meant for, so they belong in that segment rather than in none.
 */
export function segmentOfCustomer(loyalty?: Pick<ShopLoyalty, 'tierId'> | null): CustomerSegmentKey {
  if (!loyalty) return 'new_customers';
  return SEGMENT_OF_SHOP_TITLE[loyalty.tierId] || 'new_customers';
}

/** A voucher's audience, read from either of the two shapes the shop app has written. */
export interface VoucherAudience {
  /** Newer shape: the explicit list of segments. */
  target_audiences?: string[] | null;
  /** Older shape: a single segment, or the literal 'all'. */
  target_audience?: string | null;
  apply_to_all_customers?: boolean | null;
}

/**
 * Does this voucher apply to everyone?
 *
 * A voucher with no audience recorded at all counts as open to everyone. That is the safe
 * reading for the rows already in the database, which were written before anything read
 * this field: treating them as restricted would silently hide live vouchers from the very
 * customers the shop made them for.
 */
export function voucherIsForEveryone(v: VoucherAudience): boolean {
  if (v.apply_to_all_customers === true) return true;
  if (v.target_audience === 'all') return true;
  const list = Array.isArray(v.target_audiences) ? v.target_audiences : [];
  if (list.length === 0 && !v.target_audience) return true;
  return list.length >= ALL_CUSTOMER_SEGMENTS.length;
}

/** The segments a voucher is aimed at, normalised to the canonical keys. */
export function voucherSegments(v: VoucherAudience): CustomerSegmentKey[] {
  if (voucherIsForEveryone(v)) return [...ALL_CUSTOMER_SEGMENTS];
  const list = Array.isArray(v.target_audiences) ? v.target_audiences : [];
  const picked = list.filter((k): k is CustomerSegmentKey =>
    (ALL_CUSTOMER_SEGMENTS as string[]).includes(k)
  );
  if (picked.length) return picked;
  if (v.target_audience && (ALL_CUSTOMER_SEGMENTS as string[]).includes(v.target_audience)) {
    return [v.target_audience as CustomerSegmentKey];
  }
  // An audience that is recorded but unreadable is treated as open rather than as a
  // voucher nobody can ever be offered.
  return [...ALL_CUSTOMER_SEGMENTS];
}

/** Should this customer be offered this voucher? */
export function voucherTargetsSegment(v: VoucherAudience, segment: CustomerSegmentKey): boolean {
  return voucherSegments(v).includes(segment);
}
