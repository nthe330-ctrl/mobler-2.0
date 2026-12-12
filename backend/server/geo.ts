/**
 * Structured shop addresses, and turning one into a point on the map.
 *
 * A shop used to type its whole address into one free-text box. Nothing could be searched,
 * filtered or compared on it, and the coordinates — which decide whether the shop is visible
 * to customers at all — came only from the browser's "use my location" button.
 *
 * The picker is country → level 1 → level 2 → free-text detail, and the level names change
 * per country because the units do:
 *   - Vietnam has TWO levels since 1 July 2025 (Resolution 202/2025/QH15). Quận/huyện was
 *     abolished, 63 provinces became 34, and ~10,035 communes became 3,321. Level 2 is
 *     phường/xã. Asking a Vietnamese shop for a "quận" would ask for a unit that no longer exists.
 *   - Taiwan still has 縣/市 → 區, so level 2 is a district there.
 *
 * Geocoding uses Nominatim (OpenStreetMap). Its usage policy allows at most 1 request per
 * second, requires an identifying User-Agent, and forbids per-keystroke autocomplete — so this
 * runs on the server (where the rate can actually be held), only when a shop saves its address,
 * and every answer is cached.
 */

import { Express, Request, Response } from 'express';
import { COUNTRY_DIVISIONS, CountryDivisions, Division } from './data/divisions';

export interface CountryMeta {
  code: string;
  /** i18n keys; the apps render these, never the Vietnamese fallbacks below. */
  nameKey: string;
  level1Key: string;
  level2Key: string;
  nameFallback: string;
  level1Fallback: string;
  level2Fallback: string;
}

/**
 * What each level is CALLED, per country. The shape of the picker is the same everywhere;
 * only the words change, so a country that reorganises its units needs one row changed here.
 */
export const COUNTRY_META: CountryMeta[] = [
  {
    code: 'VN',
    nameKey: 'geo.country.VN',
    level1Key: 'geo.VN.level1',
    level2Key: 'geo.VN.level2',
    nameFallback: 'Việt Nam',
    level1Fallback: 'Tỉnh / Thành phố',
    level2Fallback: 'Phường / Xã'
  },
  {
    code: 'TW',
    nameKey: 'geo.country.TW',
    level1Key: 'geo.TW.level1',
    level2Key: 'geo.TW.level2',
    nameFallback: 'Đài Loan',
    level1Fallback: 'Huyện / Thành phố',
    level2Fallback: 'Quận (區)'
  }
];

function divisionsOf(code: string): CountryDivisions | undefined {
  return COUNTRY_DIVISIONS.find(c => c.code === String(code || '').toUpperCase());
}

/** The names the guest reads, assembled from the parts the shop picked. */
export function composeAddress(parts: {
  detail?: string;
  level2?: string;
  level1?: string;
  country?: string;
}): string {
  const country = COUNTRY_META.find(c => c.code === parts.country);
  return [parts.detail, parts.level2, parts.level1, country?.nameFallback]
    .map(p => String(p || '').trim())
    .filter(Boolean)
    .join(', ');
}

/**
 * Check that the picked ids actually exist, and return their names.
 *
 * Names are never taken from the client: a client could send any string, and the address a
 * customer reads would then be whatever it felt like. The ids are looked up here and the
 * names come from the dataset.
 */
export function resolveDivisions(country: string, level1Id?: string, level2Id?: string): {
  ok: boolean;
  level1?: Division;
  level2?: Division;
  reason?: string;
} {
  const c = divisionsOf(country);
  if (!c) return { ok: false, reason: 'UNKNOWN_COUNTRY' };
  if (!level1Id) return { ok: true };
  const l1 = c.level1.find(x => x.id === level1Id);
  if (!l1) return { ok: false, reason: 'UNKNOWN_LEVEL1' };
  if (!level2Id) return { ok: true, level1: { id: l1.id, name: l1.name } };
  const l2 = l1.level2.find(x => x.id === level2Id);
  if (!l2) return { ok: false, reason: 'UNKNOWN_LEVEL2' };
  return { ok: true, level1: { id: l1.id, name: l1.name }, level2: l2 };
}

// ---------------------------------------------------------------------------
// Nominatim forward geocoding
// ---------------------------------------------------------------------------

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT =
  process.env.NOMINATIM_USER_AGENT || 'Mobler/2.0 (shop address geocoding; admin@mobler.vn)';

/** Nominatim's published limit is one request per second. Hold it on our side. */
const MIN_INTERVAL_MS = 1100;
let lastCallAt = 0;
let chain: Promise<unknown> = Promise.resolve();

const cache = new Map<string, GeocodeResult | null>();
const CACHE_MAX = 2000;

export interface GeocodeResult {
  lat: number;
  lng: number;
  /** What OSM itself calls this place, so the shop can see what it matched. */
  display_name: string;
}

/**
 * Queue every call behind the last one and keep a second between them.
 *
 * Without this, two shops saving at the same moment would issue two requests in the same
 * tick, which is exactly what the usage policy forbids and what gets an application blocked.
 */
function scheduled<T>(run: () => Promise<T>): Promise<T> {
  const next = chain.then(async () => {
    const wait = Math.max(0, lastCallAt + MIN_INTERVAL_MS - Date.now());
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastCallAt = Date.now();
    return run();
  });
  // Keep the chain alive even when one call rejects, or every later call inherits the failure.
  chain = next.catch(() => undefined);
  return next;
}

/** Great-circle distance in km. Used to sanity-check a geocoder's answer. */
function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * How far a detailed hit may sit from its own district / province before we refuse it.
 *
 * Measured against the live service on 11/11: `台灣大道, 台中市` — a Taichung street with a
 * common name — came back as a point in TAIPEI, 130 km away, and a structured query for
 * 台中市/西區 came back in CHIAYI. A geocoder that confidently returns the wrong city is worse
 * than one that returns nothing: the shop looks placed, and every customer sees it in the
 * wrong place. So a fine answer is only kept when it lands near the unit it claims to be in.
 */
const MAX_KM_FROM_LEVEL2 = 25;
const MAX_KM_FROM_LEVEL1 = 60;

export async function geocodeAddress(query: string, countryCode?: string): Promise<GeocodeResult | null> {
  const key = `${countryCode || ''}|${query.trim().toLowerCase()}`;
  if (cache.has(key)) return cache.get(key)!;

  const result = await scheduled(async () => {
    const params = new URLSearchParams({ q: query, format: 'jsonv2', limit: '1', addressdetails: '0' });
    if (countryCode) params.set('countrycodes', countryCode.toLowerCase());
    try {
      const res = await fetch(`${NOMINATIM_URL}?${params.toString()}`, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000)
      });
      if (!res.ok) return null;
      const json: any = await res.json();
      const hit = Array.isArray(json) ? json[0] : null;
      if (!hit) return null;
      const lat = Number(hit.lat);
      const lng = Number(hit.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      return { lat, lng, display_name: String(hit.display_name || '') };
    } catch {
      // A geocode that cannot be reached is not an error the shop should be shown as a
      // failure to save — the caller decides what to do with null.
      return null;
    }
  });

  if (cache.size > CACHE_MAX) cache.clear();
  cache.set(key, result);
  return result;
}

/**
 * Put a picked address on the map, coarse-to-fine, and never trust a far-flung answer.
 *
 * Three things learned from the live service rather than assumed:
 *  1. The country must NOT be in the query text. The composed address ends in the country's
 *     name in the reader's language ("Đài Loan"), which Nominatim does not know; `countrycodes`
 *     is the parameter that actually constrains the search.
 *  2. A district + province query ("西區, 台中市") resolves reliably. That is the anchor.
 *  3. The detailed line may resolve to another city entirely, so it is accepted only when it
 *     lands within range of that anchor; otherwise the anchor itself is used. A point at the
 *     right district beats a confident point in the wrong city.
 */
export async function geocodeShopAddress(parts: {
  country: string;
  level1?: string;
  level2?: string;
  detail?: string;
}): Promise<GeocodeResult | null> {
  const cc = parts.country;
  const level1 = String(parts.level1 || '').trim();
  const level2 = String(parts.level2 || '').trim();
  const detail = String(parts.detail || '').trim();
  if (!level1) return null;

  const anchorQuery = [level2, level1].filter(Boolean).join(', ');
  const anchor = await geocodeAddress(anchorQuery, cc);
  // Without an anchor there is nothing to check a finer answer against, so a finer answer
  // cannot be trusted either.
  if (!anchor) return null;
  if (!detail) return anchor;

  const fine = await geocodeAddress([detail, level2, level1].filter(Boolean).join(', '), cc);
  if (!fine) return anchor;

  const limit = level2 ? MAX_KM_FROM_LEVEL2 : MAX_KM_FROM_LEVEL1;
  return distanceKm(anchor, fine) <= limit ? fine : anchor;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

export function registerGeoRoutes(app: Express) {
  /** The countries the picker offers, with the words each level goes by. */
  app.get('/api/geo/countries', (_req: Request, res: Response) => {
    res.json({
      countries: COUNTRY_META.map(c => ({
        ...c,
        level1_count: divisionsOf(c.code)?.level1.length || 0
      }))
    });
  });

  /**
   * Level 1 only — never the whole tree. The full dataset is ~148 KB; sending it to every
   * shop that opens its profile would be most of a page load for data they will use one row of.
   */
  app.get('/api/geo/:country/level1', (req: Request, res: Response) => {
    const c = divisionsOf(req.params.country);
    if (!c) return res.status(404).json({ error: 'Không hỗ trợ quốc gia này', code: 'UNKNOWN_COUNTRY' });
    res.json({ level1: c.level1.map(l => ({ id: l.id, name: l.name })) });
  });

  app.get('/api/geo/:country/level1/:id/level2', (req: Request, res: Response) => {
    const c = divisionsOf(req.params.country);
    if (!c) return res.status(404).json({ error: 'Không hỗ trợ quốc gia này', code: 'UNKNOWN_COUNTRY' });
    const l1 = c.level1.find(x => x.id === req.params.id);
    if (!l1) return res.status(404).json({ error: 'Không tìm thấy tỉnh/thành', code: 'UNKNOWN_LEVEL1' });
    res.json({ level2: l1.level2 });
  });
}
