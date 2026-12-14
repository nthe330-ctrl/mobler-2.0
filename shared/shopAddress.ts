import type { CoffeeShop } from './types';

/**
 * The address line a guest reads, in the guest's own language.
 *
 * The server composes `address` once, at save time, in `composeAddress` — and the server has
 * no language. The country name it appends is therefore always `COUNTRY_META.nameFallback`,
 * which is Vietnamese ("Đài Loan", "Việt Nam"), whatever the reader is looking at. Everything
 * else in that line is already in the right script: the division names come from each
 * country's own official dataset (台中市, 西屯區) and the detail is whatever the shop typed.
 * So the country word is the one part that has to be put back into the reader's language,
 * and this rebuilds the line from the same parts to do it.
 *
 * Deliberately NOT a translation table keyed by shop id: an address is the shop's own data,
 * not interface text. A shop that has not picked a structured address has no parts to rebuild
 * from, so its stored line is returned exactly as it is.
 */
export function localizeShopAddress(
  shop: Pick<
    CoffeeShop,
    'address' | 'address_country' | 'address_level1_name' | 'address_level2_name' | 'address_detail'
  >,
  t: (key: string, fallback?: string) => string
): string {
  const stored = String(shop?.address || '').trim();
  const code = String(shop?.address_country || '').trim().toUpperCase();
  if (!code) return stored;

  // An unknown country code has no key to translate; keep the stored line rather than
  // printing "geo.country.XX" at the end of an address.
  const country = t(`geo.country.${code}`, '');
  if (!country || country === `geo.country.${code}`) return stored;

  return [shop.address_detail, shop.address_level2_name, shop.address_level1_name, country]
    .map(part => String(part || '').trim())
    .filter(Boolean)
    .join(', ');
}
