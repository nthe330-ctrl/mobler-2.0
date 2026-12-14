/**
 * Vietnamese leaking into the Chinese / English / Thai interface (RCA 06/12/2026,
 * docs/i18n-bug-2026-12-06/FIX-I18N.md). Two halves:
 *
 *  1. The label tables themselves: every value Mobler stores has a label in every language.
 *  2. A real server: guests order in one language, the shop reads in another, 100 times over,
 *     and what the shop sees must be written in the shop's language, not the guest's.
 *
 *   npm run test:i18n-leak
 */
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  MENU_OPTION_LABELS, STANDARD_ICE_LEVELS, STANDARD_SUGAR_LEVELS, DEFAULT_CATEGORIES,
  SEEDED_DEFAULTS, menuOptionLabel, isBogoEligibleItem, isFoodCategory
} from '../../shared/menuOptions';
import { orderItemOptions, sanitizeOrderItem } from '../../shared/orderItem';
import { localizeTableName } from '../../shared/tableName';
import { localizeShopAddress } from '../../shared/shopAddress';
import { SHOP_TRANSLATIONS } from '../../shared/data/translations';
import { TRANSLATIONS } from '../../shared/context/LanguageContext';
import { DIACRITIC, REPO, listSources, scanFile } from './i18nScan';
import { publishTestFloorPlan } from './lib/testFloorPlan';

const PORT = 3989;
const BASE = `http://127.0.0.1:${PORT}/api`;
const LANGS = ['vi', 'en', 'zh-TW', 'th'] as const;
const FOREIGN = ['en', 'zh-TW', 'th'] as const;
const ROUNDS = 100;

let passed = 0;
let failed = 0;
function check(name: string, cond: unknown, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}`, extra ?? ''); }
}
/** A dictionary-backed t(), the same lookup order as LanguageContext. */
const tFor = (lang: string) => (k: string, f: string) =>
  (TRANSLATIONS as any)[lang]?.[k] || TRANSLATIONS.en[k] || TRANSLATIONS.vi[k] || f;

console.log('\nEvery stored option has a label in every language');
{
  const all = [...STANDARD_ICE_LEVELS, ...STANDARD_SUGAR_LEVELS, ...DEFAULT_CATEGORIES];
  check('every standard ice level is in the label table', STANDARD_ICE_LEVELS.every(v => MENU_OPTION_LABELS[v]),
    STANDARD_ICE_LEVELS.filter(v => !MENU_OPTION_LABELS[v]));
  check('every standard sugar level is in the label table', STANDARD_SUGAR_LEVELS.every(v => MENU_OPTION_LABELS[v]),
    STANDARD_SUGAR_LEVELS.filter(v => !MENU_OPTION_LABELS[v]));
  check('every default category is in the label table', DEFAULT_CATEGORIES.every(v => MENU_OPTION_LABELS[v]),
    DEFAULT_CATEGORIES.filter(v => !MENU_OPTION_LABELS[v]));
  check('the seeded ice default is a standard level', STANDARD_ICE_LEVELS.includes(SEEDED_DEFAULTS.ice));
  check('the seeded sugar default is a standard level', STANDARD_SUGAR_LEVELS.includes(SEEDED_DEFAULTS.sugar));
  check('the seeded category is a default category', DEFAULT_CATEGORIES.includes(SEEDED_DEFAULTS.category));
  for (const lang of FOREIGN) {
    // "frappé" is French in every language, not a Vietnamese leak.
    const leaked = all.filter(v => DIACRITIC.test(menuOptionLabel(v, lang).replace(/frappé/gi, '')));
    check(`${lang}: no seeded option label contains Vietnamese`, leaked.length === 0, leaked);
  }
  check('vi: labels are the stored values', all.every(v => menuOptionLabel(v, 'vi') === v));
  check('a value the shop typed itself is shown as typed', menuOptionLabel('Trân châu đường đen', 'zh-TW') === 'Trân châu đường đen');
  check('an empty value labels as empty, never "undefined"', menuOptionLabel(undefined, 'en') === '');
}

console.log('\nCategory logic compares stored values, not labels');
{
  check('seeded coffee qualifies for buy-1-get-1', isBogoEligibleItem({ category: SEEDED_DEFAULTS.category }));
  check('the shop flag qualifies any category', isBogoEligibleItem({ category: '咖啡', isBogoEligible: true }));
  check('tea without the flag does not qualify', !isBogoEligibleItem({ category: 'Trà & Trà sữa' }));
  check('pastries are food', isFoodCategory('Bánh ngọt & Ăn kèm'));
  check('coffee is not food', !isFoodCategory('Cà phê'));
}

console.log('\nOrder lines are written in the READER\'s language');
{
  const item = { size: 'M', ice: 'Nóng / Không đá (0%)', sugar: '30% (Ít ngọt)', note: 'ít sữa' };
  const zh = orderItemOptions(item, 'zh-TW', tFor('zh-TW'));
  check('zh-TW: option labels are Chinese', zh.includes('熱飲／無冰（0%）') && zh.includes('30%（微糖）'), zh);
  check('zh-TW: only the guest\'s own note stays Vietnamese', !DIACRITIC.test(zh.replace(item.note, '')), zh);
  const vi = orderItemOptions(item, 'vi', tFor('vi'));
  check('vi: the same order reads in Vietnamese', vi.includes('Nóng / Không đá (0%)'), vi);
  const legacy = orderItemOptions({ options: 'Size M • Ít đá (30%) • 70% (Chuẩn)' }, 'zh-TW', tFor('zh-TW'));
  check('a legacy order with only `options` is shown as stored', legacy === 'Size M • Ít đá (30%) • 70% (Chuẩn)', legacy);
  check('an order with nothing chosen is empty, not "undefined"', orderItemOptions({}, 'en', tFor('en')) === '');
  const food = orderItemOptions({ ice: '', sugar: '' }, 'th', tFor('th'));
  check('food with no ice or sugar adds no separators', food === '', food);
}

console.log('\nThe order sanitizer keeps only known, bounded fields');
{
  const s = sanitizeOrderItem({ name: 'A', quantity: 1e6, price: -5, ice: 'x'.repeat(500), evil: '<script>', options: 7 });
  check('quantity is capped', s.quantity === 99, s.quantity);
  check('a negative price becomes 0', s.price === 0, s.price);
  check('long strings are cut', (s.ice || '').length === 60);
  check('unknown fields are dropped', !('evil' in s));
  check('a non-string legacy field is dropped', s.options === undefined);
  check('a missing quantity becomes 1', sanitizeOrderItem({ name: 'B' }).quantity === 1);
}

console.log('\nTable names are written in the reader\'s language');
{
  for (const lang of FOREIGN) {
    for (const raw of ['Bàn 1 (Bàn tròn)', 'Bàn 7 (Ghế sofa)', 'Bàn 12 (Bàn chữ nhật)']) {
      const out = localizeTableName(raw, tFor(lang));
      check(`${lang}: "${raw}" → "${out}" has no Vietnamese`, !DIACRITIC.test(out) && /\d/.test(out), out);
    }
  }
  check('a name the shop typed is shown as typed', localizeTableName('VIP góc', tFor('en')) === 'VIP góc');
  check('a missing name is empty, not "undefined"', localizeTableName(undefined, tFor('en')) === '');
}

console.log("\nA shop's own address is never replaced by a hard-coded translation");
{
  /*
   * The bug this guards (14/12/2026): translateShop() used to overwrite `name` and `address`
   * from SHOP_TRANSLATIONS, a table keyed by shop id. A shop that moved could change its
   * address in the dashboard and the guest went on reading the address the table was written
   * with — for ever, on every language but the one the table happened to lack.
   */
  const src = fs.readFileSync(path.join(REPO, 'shared/context/LanguageContext.tsx'), 'utf8');
  const body = src.slice(src.indexOf('const translateShop'), src.indexOf('const translateMenuItem'));
  check('translateShop no longer takes `name` from the table', !/name:\s*localizedData\.name/.test(body));
  check('translateShop no longer takes `address` from the table', !/address:\s*localizedData\.address/.test(body));
  check('translateShop no longer takes `fullAddress` from the table', !/fullAddress:\s*localizedData\.fullAddress/.test(body));
  check('it still translates the marketing copy', /tags:\s*localizedData\.tags/.test(body));
  // The table still carries those strings; what changed is that nothing reads them as data.
  check('the old table entry is still the one that caused this', !!SHOP_TRANSLATIONS['zh-TW']?.['1']?.address);
}

console.log('\nOnly the country word in an address is translated, from the shop\'s own parts');
{
  const taichung = {
    address: '青海路11號, 西屯區, 台中市, Đài Loan',
    address_country: 'TW', address_level1_name: '台中市', address_level2_name: '西屯區', address_detail: '青海路11號'
  };
  const expect: Record<string, string> = { 'zh-TW': '台灣', th: 'ไต้หวัน', en: 'Taiwan', vi: 'Đài Loan' };
  for (const lang of LANGS) {
    const out = localizeShopAddress(taichung, tFor(lang) as any);
    check(`${lang}: "${out}" ends with ${expect[lang]}`, out.endsWith(expect[lang]), out);
    check(`${lang}: the parts the shop typed are untouched`, out.startsWith('青海路11號, 西屯區, 台中市'), out);
  }
  for (const lang of FOREIGN) {
    check(`${lang}: no Vietnamese left in the address`, !DIACRITIC.test(localizeShopAddress(taichung, tFor(lang) as any)));
  }
  check('a shop with no picked address keeps its stored line',
    localizeShopAddress({ address: '27 Ngô Đức Kế, Quận 1' } as any, tFor('zh-TW') as any) === '27 Ngô Đức Kế, Quận 1');
  check('an unknown country code does not print a translation key',
    localizeShopAddress({ ...taichung, address_country: 'ZZ' } as any, tFor('en') as any) === taichung.address);
}

console.log('\nEvery key the code asks for exists in all four languages');
{
  const scans = listSources().map(rel => scanFile(rel));
  check('the scan read source files', scans.length > 50, scans.length);
  const missing = scans.flatMap(s => s.missing.map(m => `${s.rel}:${m.line} ${m.key} [${m.langs}]`));
  check('no t(key) lacks a translation', missing.length === 0, missing.slice(0, 10));
}

// ---------------------------------------------------------------------------------------------

async function call(method: string, url: string, body?: unknown, token?: string) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as any };
}
const isoInDays = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);

async function serverRounds() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobler-i18n-'));
  const server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, JWT_SECRET: 'e2e-secret', NODE_ENV: 'test', IP_LOOKUP: 'off' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let log = '';
  server.stdout.on('data', d => (log += d));
  server.stderr.on('data', d => (log += d));
  try {
    for (let i = 0; i < 100; i++) {
      try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* not up yet */ }
      await new Promise(r => setTimeout(r, 200));
    }

    console.log(`\nA real server: ${ROUNDS} orders placed in one language, read in another`);
    const shopReg = await call('POST', '/shop/auth/register', {
      owner_name: 'Taipei Owner', phone: '0905550001', email: 'tw@test.tw', password: 'shoppass',
      shop: { name: '台北咖啡', address: '台北市信義區', openingHours: '07:00 - 22:00' }
    });
    check('a shop registers', shopReg.status === 201, shopReg.data);
    const shopId = shopReg.data.shop?.id;
    const shopToken = shopReg.data.token;
    // A shop starts with no tables and bookings off; it must publish a plan first.
    await publishTestFloorPlan(call, shopId, shopToken);

    const ices = STANDARD_ICE_LEVELS, sugars = STANDARD_SUGAR_LEVELS;
    const placed: { id: string; ice: string; sugar: string }[] = [];
    const rejected: unknown[] = [];
    let guest = '';
    for (let n = 0; n < ROUNDS; n++) {
      // A fresh guest every 10 orders: sign-ups are rate limited per address.
      if (n % 10 === 0) {
        const reg = await call('POST', '/customer/auth/register', { name: `Khách ${n}`, phone: `09066${String(n).padStart(5, '0')}`, password: 'secret1' });
        guest = reg.data.token;
      }
      const ice = ices[n % ices.length], sugar = sugars[(n * 3) % sugars.length];
      const res = await call('POST', '/bookings', {
        shop_id: shopId, date: isoInDays(2 + Math.floor(n / 8)), time: `${10 + (n % 8)}:00`, guests: 2, table_id: `t${(n % 8) + 1}`,
        order: {
          items: [{ name: '芒果', quantity: 1 + (n % 3), price: 35000, size: 'M', ice, sugar, note: n % 5 === 0 ? 'ít đá thôi' : undefined, junk: 'x' }],
          subtotal: 35000, total: 35000
        }
      }, guest);
      if (res.status === 201 || res.status === 200) placed.push({ id: res.data.booking?.id ?? res.data.id, ice, sugar });
      else rejected.push({ n, status: res.status, err: res.data?.code || res.data?.error });
    }
    check(`all ${ROUNDS} orders were accepted`, placed.length === ROUNDS, rejected.slice(0, 5));

    const list = await call('GET', `/merchant/shops/${shopId}/bookings`, undefined, shopToken);
    const bookings: any[] = Array.isArray(list.data) ? list.data : list.data.bookings || [];
    check('the shop reads its bookings', list.status === 200 && bookings.length >= placed.length, { status: list.status, n: bookings.length });

    let raw = 0, leaks: string[] = [], tableLeaks: string[] = [], junk = 0, legacyField = 0;
    for (const b of bookings) {
      for (const it of b.order?.items || []) {
        if (STANDARD_ICE_LEVELS.includes(it.ice) && STANDARD_SUGAR_LEVELS.includes(it.sugar)) raw++;
        if ('junk' in it) junk++;
        if (it.options) legacyField++;
        for (const lang of FOREIGN) {
          const line = orderItemOptions(it, lang, tFor(lang)).replace(it.note || '\u0000', '');
          if (DIACRITIC.test(line)) leaks.push(`${lang}: ${line}`);
        }
      }
      for (const lang of FOREIGN) {
        const name = localizeTableName(b.table_name, tFor(lang));
        if (DIACRITIC.test(name)) tableLeaks.push(`${lang}: ${name}`);
      }
    }
    check('every stored item carries the RAW option values', raw === placed.length, raw);
    check('no new order stores a pre-joined sentence', legacyField === 0, legacyField);
    check('unknown fields sent by the client are not stored', junk === 0, junk);
    check(`en / zh-TW / th: no Vietnamese in ${placed.length * 3} order lines`, leaks.length === 0, leaks.slice(0, 5));
    check(`en / zh-TW / th: no Vietnamese in ${bookings.length * 3} table names`, tableLeaks.length === 0, tableLeaks.slice(0, 5));

    /*
     * The shop moves. A guest must read the new address — this is the whole bug of
     * 14/12/2026, end to end, against a real server instead of a mock.
     */
    console.log('\nThe shop moves, and the guest reads the new address');
    const moved = await call('PUT', `/merchant/shops/${shopId}`, {
      address_country: 'TW', address_level1_id: 'tw09', address_level2_id: '407', address_detail: '青海路11號'
    }, shopToken);
    check('the shop saves a picked address', moved.status === 200, moved.data);
    check('the server composes the parts into one line',
      String(moved.data?.shop?.address || '').startsWith('青海路11號, 西屯區, 台中市'), moved.data?.shop?.address);

    const publicList = await call('GET', '/shops');
    const seen = (publicList.data?.shops || []).find((s: any) => String(s.id) === String(shopId));
    check('the guest list carries the shop', !!seen, publicList.status);
    check('the guest gets the NEW address, not the old one',
      String(seen?.address || '').includes('台中市') && !String(seen?.address || '').includes('台北市'), seen?.address);
    check('the guest gets the parts too, so the country can be translated',
      seen?.address_country === 'TW' && seen?.address_level2_name === '西屯區', {
        c: seen?.address_country, l2: seen?.address_level2_name
      });
    for (const lang of FOREIGN) {
      const line = localizeShopAddress(seen, tFor(lang) as any);
      check(`${lang}: the address a guest reads has no Vietnamese — "${line}"`, !DIACRITIC.test(line), line);
    }
  } catch (err) {
    failed++;
    console.error(err);
    console.error(log.slice(-3000));
  } finally {
    server.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

serverRounds().then(() => {
  console.log(`\ni18n-leak: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
});
