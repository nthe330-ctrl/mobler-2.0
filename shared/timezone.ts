/**
 * Which wall clock a shop runs on.
 *
 * Every booking deadline in Mobler is a shop-local one: a table held until "19:15" means
 * 19:15 where the shop is standing, not where the server or the customer happens to be.
 * Before this module there was a single process-wide `SHOP_TIMEZONE`, so a Taichung shop
 * was told it was 18:19 when its own clock said 19:19 — an hour of every deadline, silently
 * wrong, with no way for the shop to see it or fix it.
 *
 * Resolution order, strongest evidence first:
 *   1. a timezone the shop set by hand      — nobody overrides a human
 *   2. the shop's own coordinates           — fixed to the building, survives travel and VPNs
 *   3. the country the registering IP is in — a guess, but a usable one
 *   4. the platform default                 — labelled as such, never pretending to be known
 *
 * On accuracy: `timezoneFromCoords` matches rectangles, and real borders are not rectangles.
 * That is deliberate and safe *for the regions listed*, because every box here sits inside a
 * single UTC offset with no daylight saving — Vietnam, Cambodia, Laos and Thailand are all
 * UTC+7; Taiwan, China, Hong Kong, Macau, Singapore, Malaysia and the Philippines are all
 * UTC+8; Japan and Korea are both UTC+9. So a point that lands in a neighbour's box gets a
 * different zone *name* and the identical wall clock, which is what the product actually
 * depends on. Anywhere a rectangle could straddle two offsets or a DST boundary, there is no
 * box at all and the function returns null, so the caller falls through to weaker evidence
 * instead of being told a confident lie. Add a box only when that invariant still holds.
 */

export type TimezoneSource = 'manual' | 'coords' | 'ip' | 'default';

/** Used when nothing better is known. Overridable per deployment via SHOP_TIMEZONE. */
export const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';

/**
 * Countries with exactly one timezone and no daylight saving, so a country code alone
 * settles the wall clock. Countries with several zones (Indonesia, Australia, the US,
 * Russia) or with overseas territories under the same code are deliberately absent:
 * for those the code is not enough, and guessing is worse than falling back.
 */
const COUNTRY_TIMEZONE: Readonly<Record<string, string>> = {
  VN: 'Asia/Ho_Chi_Minh',
  TW: 'Asia/Taipei',
  JP: 'Asia/Tokyo',
  KR: 'Asia/Seoul',
  TH: 'Asia/Bangkok',
  SG: 'Asia/Singapore',
  MY: 'Asia/Kuala_Lumpur',
  HK: 'Asia/Hong_Kong',
  MO: 'Asia/Macau',
  PH: 'Asia/Manila',
  KH: 'Asia/Phnom_Penh',
  LA: 'Asia/Vientiane',
  MM: 'Asia/Yangon',
  CN: 'Asia/Shanghai',
  IN: 'Asia/Kolkata',
  BD: 'Asia/Dhaka',
  NP: 'Asia/Kathmandu',
  LK: 'Asia/Colombo',
  BN: 'Asia/Brunei',
  AE: 'Asia/Dubai',
  QA: 'Asia/Qatar',
  KW: 'Asia/Kuwait',
  SA: 'Asia/Riyadh'
};

interface Box {
  /** Southern and northern edge, degrees north. */
  lat: [number, number];
  /** Western and eastern edge, degrees east. */
  lng: [number, number];
  tz: string;
}

/**
 * Checked in order, first match wins. Ordering only matters where two boxes overlap, and
 * every such overlap here is between zones of the same offset (see the note at the top),
 * so the order affects the stored zone name and never the time the shop is shown.
 */
const BOXES: readonly Box[] = [
  { lat: [21.8, 25.4], lng: [119.3, 122.1], tz: 'Asia/Taipei' },        // Taiwan incl. Penghu
  { lat: [33.0, 38.7], lng: [124.5, 129.6], tz: 'Asia/Seoul' },         // South Korea
  { lat: [24.0, 45.6], lng: [122.9, 146.0], tz: 'Asia/Tokyo' },         // Japan
  { lat: [8.0, 23.6], lng: [102.1, 109.6], tz: 'Asia/Ho_Chi_Minh' },    // Vietnam (UTC+7 block)
  { lat: [5.5, 20.5], lng: [97.3, 105.7], tz: 'Asia/Bangkok' },         // Thailand (UTC+7 block)
  { lat: [1.1, 7.4], lng: [103.6, 104.1], tz: 'Asia/Singapore' },       // Singapore
  { lat: [0.8, 7.4], lng: [99.6, 119.3], tz: 'Asia/Kuala_Lumpur' },     // Malaysia (UTC+8 block)
  { lat: [22.1, 22.6], lng: [113.8, 114.5], tz: 'Asia/Hong_Kong' },     // Hong Kong
  { lat: [4.6, 21.1], lng: [116.9, 126.6], tz: 'Asia/Manila' },         // Philippines
  { lat: [18.1, 53.6], lng: [73.5, 134.8], tz: 'Asia/Shanghai' }        // mainland China, one offset nationwide
];

/** True when the runtime can actually format in this zone. Never throws. */
export function isValidTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * A shop's timezone from its coordinates, or null when the point is outside every region
 * this table can answer for without guessing across an offset boundary.
 */
export function timezoneFromCoords(lat: unknown, lng: unknown): string | null {
  const y = Number(lat);
  const x = Number(lng);
  if (!Number.isFinite(y) || !Number.isFinite(x)) return null;
  if (Math.abs(y) > 90 || Math.abs(x) > 180) return null;
  // 0,0 is in the Atlantic and is what a broken geolocation call returns, not a shop.
  if (y === 0 && x === 0) return null;
  for (const b of BOXES) {
    if (y >= b.lat[0] && y <= b.lat[1] && x >= b.lng[0] && x <= b.lng[1]) return b.tz;
  }
  return null;
}

/** A shop's timezone from an ISO 3166-1 alpha-2 country code, or null when the code has several. */
export function timezoneFromCountry(code: unknown): string | null {
  const key = String(code || '').trim().toUpperCase();
  return COUNTRY_TIMEZONE[key] || null;
}

export interface TimezoneEvidence {
  /** Set by a person at the shop. Wins outright. */
  manual?: unknown;
  /** The shop's own position. */
  coords?: { lat?: unknown; lng?: unknown } | null;
  /** Where the request registering the shop appeared to come from. */
  ipCoords?: { lat?: unknown; lng?: unknown } | null;
  ipCountryCode?: unknown;
  /** Platform default; pass the deployment's SHOP_TIMEZONE when it differs. */
  fallback?: string;
}

/**
 * Pick a shop's timezone and say where it came from.
 *
 * The source is stored alongside the zone on purpose: a shop that was guessed from an IP
 * can be shown as a guess and corrected, while one the owner set by hand is never quietly
 * recomputed underneath them. A silent guess is how the original bug stayed invisible.
 */
export function resolveShopTimezone(evidence: TimezoneEvidence): { timezone: string; source: TimezoneSource } {
  const fallback = isValidTimezone(evidence.fallback) ? evidence.fallback : DEFAULT_TIMEZONE;

  if (isValidTimezone(evidence.manual)) return { timezone: evidence.manual, source: 'manual' };

  const fromCoords = evidence.coords ? timezoneFromCoords(evidence.coords.lat, evidence.coords.lng) : null;
  if (fromCoords) return { timezone: fromCoords, source: 'coords' };

  // The IP path is allowed to use the provider's coordinates as well as its country code:
  // both describe the same guess, and the coordinates resolve countries the code table
  // deliberately leaves out.
  const fromIpCoords = evidence.ipCoords ? timezoneFromCoords(evidence.ipCoords.lat, evidence.ipCoords.lng) : null;
  if (fromIpCoords) return { timezone: fromIpCoords, source: 'ip' };

  const fromIpCountry = timezoneFromCountry(evidence.ipCountryCode);
  if (fromIpCountry) return { timezone: fromIpCountry, source: 'ip' };

  return { timezone: fallback, source: 'default' };
}
