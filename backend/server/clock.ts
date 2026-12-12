/**
 * The shops' wall clock.
 *
 * A booking's date and time are always the shop's own local ones. Comparing them against
 * the server's clock (which may run anywhere) or the customer's clock (which may be in
 * another country) shifts every deadline by the timezone difference — so every deadline in
 * the system is computed from here.
 *
 * "The shop's local time" now means *that* shop's, read from its own record. Until this
 * module existed there was one process-wide constant instead, and `coreRoutes.ts` carried a
 * second private copy of the same function, so a shop outside the deployment's default zone
 * was shown the wrong hour on its dashboard and had every no-show deadline moved with it.
 * Both copies are gone; this is the only clock.
 *
 * `SHOP_TIMEZONE` survives as the fallback for a shop whose own zone could not be
 * determined (see shared/timezone.ts), not as the answer for every shop.
 */

import { db } from './db';
import { CoffeeShop } from '../../shared/types';
import { DEFAULT_TIMEZONE, isValidTimezone } from '../../shared/timezone';

/** Fallback zone for shops with none of their own. */
export const SHOP_TIMEZONE = isValidTimezone(process.env.SHOP_TIMEZONE)
  ? (process.env.SHOP_TIMEZONE as string)
  : DEFAULT_TIMEZONE;

export interface ShopClock {
  /** YYYY-MM-DD in the shop's timezone. */
  today: string;
  /** HH:MM (24h) in the shop's timezone. */
  now: string;
}

/**
 * Wall clock in one timezone. An unusable zone falls back rather than throwing: a shop with
 * a bad stored value must still be able to run a shift, just on the default clock.
 */
export function shopClock(timezone: string = SHOP_TIMEZONE, at: Date = new Date()): ShopClock {
  const zone = isValidTimezone(timezone) ? timezone : SHOP_TIMEZONE;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(at);
  const get = (t: string) => parts.find(p => p.type === t)?.value || '00';
  return { today: `${get('year')}-${get('month')}-${get('day')}`, now: `${get('hour')}:${get('minute')}` };
}

/** The zone one shop record runs on. */
export function timezoneOf(shop?: Pick<CoffeeShop, 'timezone'> | null): string {
  return shop && isValidTimezone(shop.timezone) ? (shop.timezone as string) : SHOP_TIMEZONE;
}

/** The wall clock of one shop record. */
export function clockForShopRecord(shop?: Pick<CoffeeShop, 'timezone'> | null, at: Date = new Date()): ShopClock {
  return shopClock(timezoneOf(shop), at);
}

/** The wall clock of one shop, by id. An unknown id gets the fallback clock. */
export function clockForShop(shopId: string, at: Date = new Date()): ShopClock {
  return clockForShopRecord(db.getShopById(shopId), at);
}
