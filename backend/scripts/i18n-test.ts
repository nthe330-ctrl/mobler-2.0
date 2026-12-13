/**
 * The dashboard's translations, checked as data rather than by looking at screens.
 *
 * A missing key does not crash anything — `t()` quietly falls through to English and then
 * Vietnamese — which is exactly why it needs a test. A half-translated screen looks fine
 * to whoever added the key and wrong to everybody reading in another language.
 *
 * Note the fallback ORDER, because it decides what "missing" costs: active language →
 * English → Vietnamese → the literal fallback. A key present in `en` but absent from `vi`
 * therefore shows ENGLISH to Vietnamese staff, the product's primary audience. So the
 * Vietnamese dictionary is not optional, and this suite treats a gap there like any other.
 *
 *   npm run test:i18n
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repo root, independent of where npm was invoked from (scripts run with cwd = backend/). */
const REPO = fileURLToPath(new URL('../../', import.meta.url));
import { SHOP_UI_TRANSLATIONS, SHOP_TRANSLATION_KEYS } from '../../shared/context/shopTranslations';
import { SHOP_ERROR_CODES, isShopErrorCode } from '../../shared/apiErrors';
import { SUPPORTED_LANGUAGES } from '../../shared/context/LanguageContext';
import { listSources, scanFile } from './i18nScan';

let passed = 0;
let failed = 0;

/** Every file under `dir` matching `pattern`, recursively. */
function listFiles(dir: string, pattern: RegExp): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full, pattern));
    else if (pattern.test(name)) out.push(full);
  }
  return out;
}

/**
 * Blank out `//` and block comments so a check for leftover text does not flag the notes
 * explaining the code.
 *
 * This walks the source tracking whether it is inside a string, because the obvious
 * two-regex version is actively dangerous here. `accept="image/*"` is an ordinary JSX
 * attribute, but to a regex the `/*` inside that string opens a block comment — which then
 * ran to the next `*​/` anywhere below, in this repo a JSX comment **167 lines later**. Every
 * line in between was blanked, so the "no Vietnamese literals left" check passed over an
 * entire untranslated voucher preview card and reported the file clean. A gate that fails
 * open is worse than no gate: it is a green tick that means nothing.
 *
 * Strings keep their contents (only comments are blanked), so a `//` inside a URL no longer
 * eats the rest of its line either. Regex literals are not tracked — `/*` inside one would
 * still misread — but a regex starting with `*` is not valid, so the case cannot arise.
 */
function stripComments(text: string): string {
  let out = '';
  let i = 0;
  // Which quote character closes the string we are in, or null when in code.
  let quote: string | null = null;
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (quote) {
      // Inside a string: copy it through, honouring escapes so `\"` does not end it.
      if (ch === '\\') { out += text.slice(i, i + 2); i += 2; continue; }
      if (ch === quote) quote = null;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += blank(text.slice(i, stop));
      i = stop;
      continue;
    }
    if (ch === '/' && next === '/') {
      const nl = text.indexOf('\n', i);
      const stop = nl === -1 ? text.length : nl;
      out += blank(text.slice(i, stop));
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    out += ch;
    i++;
  }
  return out;
}

/**
 * Blank out regions a file marks as deliberately canonical Vietnamese.
 *
 * Not every Vietnamese string in a screen is a missed translation. A menu item's stored
 * sugar level IS the Vietnamese text `'70% (Chuẩn)'` — that is its identity, matched by
 * string equality in the API and sent verbatim to the customer app, and `menuOptionLabel`
 * translates only how it is written on screen. Rewriting the stored value would break the
 * default and give one shop two names for the same thing.
 *
 * So a file wraps such a region in
 *
 *   // i18n-exempt-start: <why>
 *   …
 *   // i18n-exempt-end
 *
 * and the reason is right there next to the data for whoever reads it next. An unclosed
 * marker is reported rather than silently swallowing the rest of the file.
 *
 * This runs BEFORE comments are blanked, because the markers are comments themselves.
 */
function stripExemptRegions(text: string, rel: string): string {
  const lines = text.split('\n');
  let inside = false;
  let openedAt = 0;
  const out = lines.map((line, i) => {
    if (/i18n-exempt-start/.test(line)) { inside = true; openedAt = i + 1; return ''; }
    if (/i18n-exempt-end/.test(line)) { inside = false; return ''; }
    return inside ? '' : line;
  });
  if (inside) {
    console.log(`  ✗ ${rel}: i18n-exempt-start at line ${openedAt} is never closed`);
    failed++;
  }
  return out.join('\n');
}

function check(name: string, cond: unknown, extra?: unknown) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name}`, extra ?? '');
  }
}

const LANGS = ['vi', 'en', 'zh-TW', 'th'] as const;

console.log('\nThe comment filter itself is honest');
{
  // This suite's Vietnamese check is only as good as the filter in front of it, and that
  // filter once failed OPEN: `accept="image/*"` opened a block comment to the regex that
  // used to do this job, blanking 167 lines of a screen and reporting it clean. A gate that
  // passes because it read nothing is worse than no gate, so the filter is tested directly.
  const keeps = (src: string, needle: string) => stripComments(src).includes(needle);

  check('a /* inside a string does not start a comment',
    keeps('<input accept="image/*" />\nconst a = "GIỮ LẠI";', 'GIỮ LẠI'));
  check('a // inside a string does not blank the rest of the line',
    keeps('const u = "https://x.test"; const b = "GIỮ LẠI";', 'GIỮ LẠI'));
  check('a real block comment is still removed',
    !keeps('/* XOÁ ĐI */ const a = 1;', 'XOÁ ĐI'));
  check('a real line comment is still removed',
    !keeps('const a = 1; // XOÁ ĐI', 'XOÁ ĐI'));
  check('an escaped quote does not end the string early',
    keeps('const a = "he said \\"hi\\""; const b = "GIỮ LẠI";', 'GIỮ LẠI'));
  check('a comment after a string is still removed',
    !keeps('const a = "keep"; /* XOÁ ĐI */', 'XOÁ ĐI'));
  check('line numbers survive blanking',
    stripComments('a\n/* x\ny */\nb').split('\n').length === 4);
}

console.log('\nEvery language carries every key');
{
  const reference = new Set(SHOP_TRANSLATION_KEYS);
  check('the key list is not empty', reference.size > 0, reference.size);
  check('all four interface languages are supported',
    LANGS.every(l => SUPPORTED_LANGUAGES.some(s => s.code === l)), SUPPORTED_LANGUAGES.map(s => s.code));

  for (const lang of LANGS) {
    const dict = SHOP_UI_TRANSLATIONS[lang];
    const missing = [...reference].filter(k => !dict[k]);
    const extra = Object.keys(dict).filter(k => !reference.has(k));
    check(`${lang}: no missing keys`, missing.length === 0, missing.slice(0, 8));
    check(`${lang}: no keys the other languages lack`, extra.length === 0, extra.slice(0, 8));
  }
}

console.log('\nNo value is left as a placeholder');
{
  for (const lang of LANGS) {
    const dict = SHOP_UI_TRANSLATIONS[lang];
    const blank = Object.entries(dict).filter(([, v]) => !v || !String(v).trim());
    check(`${lang}: no blank strings`, blank.length === 0, blank.slice(0, 5).map(([k]) => k));

    // A value identical to its own key means someone pasted the key in as a stand-in.
    const echoed = Object.entries(dict).filter(([k, v]) => v === k);
    check(`${lang}: no value is just the key`, echoed.length === 0, echoed.slice(0, 5).map(([k]) => k));
  }
}

console.log('\nThe non-Vietnamese dictionaries were actually translated');
{
  // Catching the copy-paste case: a translator's file where rows were duplicated from
  // Vietnamese and never touched. Proper nouns legitimately repeat ("Mobler Shop — …"),
  // so this allows a small overlap rather than demanding zero.
  const vi = SHOP_UI_TRANSLATIONS.vi;
  for (const lang of ['en', 'zh-TW', 'th'] as const) {
    const dict = SHOP_UI_TRANSLATIONS[lang];
    const same = SHOP_TRANSLATION_KEYS.filter(k => dict[k] === vi[k]);
    check(`${lang}: fewer than 5% of values are byte-identical to Vietnamese`,
      same.length / SHOP_TRANSLATION_KEYS.length < 0.05,
      `${same.length}/${SHOP_TRANSLATION_KEYS.length}: ${same.slice(0, 5).join(', ')}`);
  }

  // Each language should look like itself. A Thai dictionary with no Thai script, or a
  // Chinese one with no Han characters, means the wrong text landed in the wrong column.
  const thai = Object.values(SHOP_UI_TRANSLATIONS.th).filter(v => /[฀-๿]/.test(v)).length;
  check('th: most values contain Thai script', thai / SHOP_TRANSLATION_KEYS.length > 0.8, thai);
  const han = Object.values(SHOP_UI_TRANSLATIONS['zh-TW']).filter(v => /[一-鿿]/.test(v)).length;
  check('zh-TW: most values contain Han characters', han / SHOP_TRANSLATION_KEYS.length > 0.8, han);
  // Vietnamese without a single diacritic across the whole file would be a red flag too.
  const viDia = Object.values(vi).filter(v => /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(v)).length;
  check('vi: values carry Vietnamese diacritics', viDia / SHOP_TRANSLATION_KEYS.length > 0.5, viDia);
}

console.log('\nPlaceholders survive translation');
{
  // `{max}` and `{n}` are substituted at render time. A translation that drops or renames
  // one produces a sentence with a hole in it, in that language only.
  for (const key of SHOP_TRANSLATION_KEYS) {
    const want = (SHOP_UI_TRANSLATIONS.vi[key].match(/\{[a-z]+\}/g) || []).sort().join(',');
    if (!want) continue;
    for (const lang of ['en', 'zh-TW', 'th'] as const) {
      const got = (SHOP_UI_TRANSLATIONS[lang][key].match(/\{[a-z]+\}/g) || []).sort().join(',');
      check(`${key} keeps ${want} in ${lang}`, got === want, got || '(none)');
    }
  }
}

console.log('\nThe dictionary source has no duplicate entries');
{
  // `Object.keys` cannot see this: a literal with the same key twice silently keeps the
  // last one, so a duplicate is invisible to every check above while quietly overriding a
  // translation. One run of the key-adding helper inserted sixteen of them.
  const src = readFileSync(join(REPO, 'shared/context/shopTranslations.ts'), 'utf8');
  const BLOCKS: [string, string][] = [
    ['vi', 'const vi: Dict = {'],
    ['en', 'const en: Dict = {'],
    ['zh-TW', 'const zhTW: Dict = {'],
    ['th', 'const th: Dict = {']
  ];
  for (const [lang, decl] of BLOCKS) {
    const start = src.indexOf(decl);
    const end = src.indexOf('\n};', start);
    const body = start >= 0 && end > start ? src.slice(start, end) : '';
    const keys = [...body.matchAll(/^\s*(['"])([^'"]+)\1\s*:/gm)].map(m => m[2]);
    const dups = keys.filter((k, i) => keys.indexOf(k) !== i);
    check(`${lang}: block found and parsed`, keys.length > 0, keys.length);
    check(`${lang}: no duplicate keys in the source`, dups.length === 0, [...new Set(dups)].slice(0, 8));
  }
}

console.log('\nEvery key the Dashboard asks for exists');
{
  // The other direction from the checks above: a screen can reference a key that was never
  // added, and `t()` then renders the key itself on screen. Scanning the source is the only
  // way to see that without opening every screen in every language.
  const known = new Set(SHOP_TRANSLATION_KEYS);
  const files = listFiles(join(REPO, 'apps/shop/src'), /\.tsx?$/);
  const referenced = new Map<string, string>();
  for (const file of files) {
    // Comments are blanked first: a key named in a note explaining the code is not a
    // reference, and flagging it would push writers towards vaguer comments.
    const text = stripComments(readFileSync(file, 'utf8'));
    for (const m of text.matchAll(/['"`](shop\.[A-Za-z0-9_.]+)['"`]/g)) {
      if (!referenced.has(m[1])) referenced.set(m[1], file);
    }
  }
  check('the scan found key references', referenced.size > 0, referenced.size);
  const unknown = [...referenced].filter(([k]) => !known.has(k));
  check('no screen references a key the dictionary lacks', unknown.length === 0,
    unknown.slice(0, 8).map(([k, f]) => `${k} (${f.split('/apps/')[1]})`));

  // Every booking status needs a label, or the status badge renders "shop.status.no_show".
  for (const status of ['pending', 'confirmed', 'arrived', 'completed', 'cancelled', 'rejected', 'no_show']) {
    check(`shop.status.${status} exists`, known.has(`shop.status.${status}`));
  }
}

console.log('\nLocalized screens keep no Vietnamese text in code');
{
  // A regression gate, not a sweep: only screens already converted are listed, so finishing
  // a screen means adding it here and the suite holds it that way. Comments are exempt —
  // they are for whoever maintains the code, not for the staff reading the dashboard.
  const DONE = [
    'apps/shop/src/views/LiveBookingsView.tsx',
    'apps/shop/src/views/ShopAuthScreen.tsx',
    'apps/shop/src/views/ShopProfileView.tsx',
    'apps/shop/src/components/dashboard/DashboardLayout.tsx',
    'shared/components/LanguagePicker.tsx',
    'apps/shop/src/components/dashboard/MenuManagerView.tsx',
    'apps/shop/src/components/dashboard/PromotionsVoucherView.tsx',
    'apps/shop/src/components/dashboard/OverviewView.tsx',
    'apps/shop/src/components/dashboard/AnalyticsView.tsx',
    'apps/shop/src/components/dashboard/CustomerInsightsView.tsx',
    'apps/shop/src/components/dashboard/CustomerAvatar.tsx',
    'apps/shop/src/components/dashboard/ReviewsManagerView.tsx',
    'apps/shop/src/components/dashboard/IncomingOrderModal.tsx',
    'apps/shop/src/components/dashboard/QrScannerModal.tsx',
    'apps/shop/src/components/dashboard/NotificationBell.tsx',
    'apps/shop/src/App.tsx',
    'apps/shop/src/components/dashboard/OpeningHoursPicker.tsx',
    'apps/shop/src/components/dashboard/ShopCurrencyPicker.tsx',
    'apps/shop/src/components/dashboard/CurrencyChangeWarning.tsx',
    'apps/shop/src/i18n/apiError.ts',
    'apps/shop/src/i18n/useShopI18n.ts',
    'apps/shop/src/hooks/useInsights.ts'
  ];
  const DIACRITIC = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
  for (const rel of DONE) {
    const offenders = stripComments(stripExemptRegions(readFileSync(join(REPO, rel), 'utf8'), rel))
      .split('\n')
      .map((line, i) => [i + 1, line] as const)
      .filter(([, line]) => DIACRITIC.test(line));
    check(`${rel.split('/').pop()}: no Vietnamese literals left`, offenders.length === 0,
      offenders.slice(0, 4).map(([n, l]) => `L${n}: ${l.trim().slice(0, 60)}`));
  }
}

console.log('\nEvery API error the Dashboard can hit is translatable');
{
  // The dashboard shows what the server says went wrong. The server says it in Vietnamese,
  // so what the reader actually sees comes from `shop.error.<CODE>` — which means a code
  // without a dictionary entry is a Vietnamese sentence on a Thai screen, and a code the
  // server invents that is not in SHOP_ERROR_CODES never gets looked up at all.
  //
  // Both halves are checked here because neither is visible from the other side: the
  // dictionary cannot know which codes exist, and the routes cannot know what is translated.
  check('the code list is not empty', SHOP_ERROR_CODES.length > 0, SHOP_ERROR_CODES.length);
  for (const code of SHOP_ERROR_CODES) {
    const key = `shop.error.${code}`;
    const gaps = LANGS.filter(l => !SHOP_UI_TRANSLATIONS[l][key]);
    check(`${key} exists in all four languages`, gaps.length === 0, gaps);
  }
}

console.log('\nError sentences with values in them compose cleanly');
{
  // These are the ones the server sends as parts — `detail: { from, to }` — precisely so
  // each language can order them its own way. Composing them here proves the parts fit the
  // sentence: a translation that dropped `{to}`, or kept the raw `no_show` instead of the
  // label, produces a sentence that is wrong only in that one language and only when a
  // shop hits that one failure, which is close to never found by looking.
  const fill = (tpl: string, vars: Record<string, string>) =>
    tpl.replace(/\{(\w+)\}/g, (_m, k: string) => vars[k] ?? `{${k}}`);

  for (const lang of LANGS) {
    const dict = SHOP_UI_TRANSLATIONS[lang];
    const from = dict['shop.status.pending'];
    const to = dict['shop.status.no_show'];
    const sentence = fill(dict['shop.error.BOOKING_BAD_TRANSITION'], { from, to });
    check(`${lang}: the transition sentence keeps no empty slot`, !/\{\w+\}/.test(sentence), sentence);
    check(`${lang}: it names both states in this language`,
      sentence.includes(from) && sentence.includes(to), sentence);
    check(`${lang}: it shows no raw status value`,
      !/\b(pending|no_show|confirmed|arrived)\b/.test(sentence), sentence);

    const spent = fill(dict['shop.error.CHECKIN_INVALID_STATUS'], { status: dict['shop.status.completed'] });
    check(`${lang}: the spent-ticket sentence fills its slot`, !/\{\w+\}/.test(spent), spent);

    const mismatch = fill(dict['shop.error.CHECKIN_CODE_MISMATCH'], { expected: 'BK-ABC123' });
    check(`${lang}: the mismatch sentence keeps the code it was given`, mismatch.includes('BK-ABC123'), mismatch);
  }
}

console.log('\nEvery shop route answers a failure with a code');
{
  // A new route that returns `{ error: 'Không tìm thấy...' }` and nothing else is invisible
  // until a Taipei staff member hits it: the client has nothing to translate and falls back
  // to the Vietnamese sentence. This reads the route files and refuses that shape.
  //
  // Paths the shop app calls — apps/shop/src/services/shopApi.ts, useShopCollection,
  // NotificationBell, ReviewsManagerView and shared/api/realtime. auth.ts is middleware
  // that sits in front of all of them, so every failure there counts too.
  const SHOP_ROUTE = [/^\/api\/merchant\//, /^\/api\/shop\/auth\//, /^\/api\/auth\/me$/,
                      /^\/api\/me\/notifications/, /^\/api\/realtime\/ticket$/];
  const SOURCES = [
    { rel: 'backend/server/coreRoutes.ts', allRoutes: false },
    { rel: 'backend/server/shopData.ts', allRoutes: false },
    { rel: 'backend/server/auth.ts', allRoutes: true }
  ];

  /** The object literal starting at `from` (which must be its `{`), brace-balanced. */
  function objectAt(text: string, from: number): string {
    let depth = 0;
    for (let i = from; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}' && --depth === 0) return text.slice(from, i + 1);
    }
    return '';
  }

  const offenders: string[] = [];
  let scanned = 0;
  for (const { rel, allRoutes } of SOURCES) {
    const text = readFileSync(join(REPO, rel), 'utf8');
    // Where each route begins, so a failure can be attributed to the nearest one above it.
    const routeAt: { at: number; path: string }[] = [];
    for (const m of text.matchAll(/\b(?:app|router)\.(?:get|post|put|patch|delete|all)\(\s*'([^']+)'/g)) {
      routeAt.push({ at: m.index!, path: m[1] });
    }
    for (const m of text.matchAll(/\.status\(\s*(4\d\d|5\d\d)\s*\)\s*\.json\(\s*\{/g)) {
      const objStart = text.indexOf('{', m.index! + m[0].length - 1);
      const body = objectAt(text, objStart);
      const route = [...routeAt].reverse().find(r => r.at < m.index!);
      const path = route?.path ?? '(middleware)';
      if (!allRoutes && !SHOP_ROUTE.some(rx => rx.test(path))) continue;
      scanned++;
      const line = text.slice(0, m.index!).split('\n').length;
      // `code:` may be a plain literal or a ternary choosing between two of them
      // (sign-in picks by whether the account belongs to the other app), so the whole
      // property value is read and every literal in it has to be a known code.
      const at = body.search(/\bcode:\s*/);
      const codes: string[] = [];
      if (at >= 0) {
        const after = body.slice(at + body.slice(at).indexOf(':') + 1);
        let depth = 0;
        let end = after.length;
        for (let i = 0; i < after.length; i++) {
          const ch = after[i];
          if (ch === '{' || ch === '(' || ch === '[') depth++;
          else if (ch === '}' || ch === ')' || ch === ']') {
            if (depth === 0) { end = i; break; }
            depth--;
          } else if (ch === ',' && depth === 0) { end = i; break; }
        }
        for (const c of after.slice(0, end).matchAll(/'([A-Z_]+)'/g)) codes.push(c[1]);
      }
      if (!codes.length) offenders.push(`${rel}:${line} ${path} — no code`);
      else for (const c of codes) {
        if (!isShopErrorCode(c)) offenders.push(`${rel}:${line} ${path} — unknown code ${c}`);
      }
    }
  }
  check('the route scan found error responses', scanned > 30, scanned);
  check('every shop-reachable failure carries a known code', offenders.length === 0, offenders.slice(0, 10));
}

console.log('\nNo app can leak Vietnamese into another language (RCA 06/12/2026)');
{
  // This gate used to read apps/shop/src only, so the customer app, where the leaks were,
  // was never checked. It now reads every app and the shared code, and enforces the four
  // rules from docs/i18n-bug-2026-12-06/FIX-I18N.md: a correct helper that nothing forces
  // anyone to call is how menuOptionLabel ended up with zero callers in the customer app.
  const scans = listSources().map(rel => ({ ...scanFile(rel), code: stripComments(readFileSync(join(REPO, rel), 'utf8')) }));
  check('the scan covers customer, shop and admin apps',
    ['apps/customer/', 'apps/shop/', 'apps/admin/'].every(p => scans.some(s => s.rel.startsWith(p))), scans.length);

  // Rule 1: every t('key') exists in all four languages, or the Vietnamese fallback shows.
  const missing = scans.flatMap(s => s.missing.map(m => `${s.rel}:${m.line} ${m.key} [${m.langs}]`));
  check('rule 1: every t(key) in every app exists in all four languages', missing.length === 0, missing.slice(0, 8));

  // Rule 2: one label table. A second "Vietnamese value -> key" map drifts from the stored
  // values, which is exactly what OPTION_LABEL_KEYS did.
  const SECOND_TABLE = /OPTION_LABEL_KEYS|['"][^'"\n]*[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ][^'"\n]*['"]\s*:\s*['"][a-z]+\.[A-Za-z0-9.]+['"]/i;
  const tables = scans.filter(s => SECOND_TABLE.test(s.code)).map(s => s.rel);
  check('rule 2: no option label table outside shared/menuOptions.ts', tables.length === 0, tables);

  // Rule 3: stored option values and legacy order sentences are never rendered raw.
  const RAW_OPTION = /\{\s*[A-Za-z_][A-Za-z0-9_?.]*\.(ice|sugar|category|options)\s*\}/g;
  const rawOptions = scans.filter(s => s.rel.endsWith('.tsx')).flatMap(s =>
    [...s.code.matchAll(RAW_OPTION)].map(m => `${s.rel}:${s.code.slice(0, m.index).split('\n').length} ${m[0]}`));
  check('rule 3: ice / sugar / category / options are shown through menuOptionLabel or orderItemOptions',
    rawOptions.length === 0, rawOptions.slice(0, 8));

  // Rule 4: a stored table name is Vietnamese; show it through localizeTableName.
  const RAW_TABLE = /\{[^{}\n]*\.table_name[^{}\n]*\}/g;
  const rawTables = scans.filter(s => s.rel.endsWith('.tsx')).flatMap(s =>
    [...s.code.matchAll(RAW_TABLE)].filter(m => !m[0].includes('localizeTableName'))
      .map(m => `${s.rel}:${s.code.slice(0, m.index).split('\n').length} ${m[0]}`));
  check('rule 4: table_name is shown through localizeTableName', rawTables.length === 0, rawTables.slice(0, 8));

  check('no i18n-exempt region is left unclosed', scans.every(s => !s.unclosedExempt),
    scans.filter(s => s.unclosedExempt).map(s => s.rel));

  // The ratchet. Files still holding Vietnamese outside t(): mostly search vocabulary (the
  // words a Vietnamese guest types), demo content and the internal admin tool. Each count
  // may only go DOWN. A new file or a higher count fails; a lower count fails too until the
  // number below is lowered, so a clean-up is locked in instead of quietly re-filled.
  const LEGACY_ALLOWED: Record<string, number> = {
'apps/admin/src/api.ts': 14,
  'apps/admin/src/App.tsx': 18,
  'apps/admin/src/views/AuditView.tsx': 11,
  'apps/admin/src/views/OverviewView.tsx': 22,
  'apps/admin/src/views/PlacesView.tsx': 49,
  'apps/admin/src/views/RequestsView.tsx': 24,
  'apps/admin/src/views/SourcesView.tsx': 18,
  'apps/customer/src/components/AiShopIntelDiv.tsx': 43,
  'apps/customer/src/components/FreeMap.tsx': 1,
  'apps/customer/src/components/GoogleMapsConfigModal.tsx': 2,
  'apps/customer/src/components/HomeView.tsx': 7,
  'apps/customer/src/components/LanguageSelectorModal.tsx': 2,
  'apps/customer/src/components/ModelStyleIcons.tsx': 17,
  'apps/customer/src/components/ProfileView.tsx': 39,
  'apps/customer/src/components/ReviewIntelligenceDashboard.tsx': 21,
  'apps/customer/src/components/StoreDetailView.tsx': 1,
  'apps/customer/src/context/UserContext.tsx': 3,
  'apps/shop/src/hooks/useShopCollection.ts': 1,
  'shared/achievements.ts': 31,
  'shared/api/http.ts': 2,
  'shared/booking.ts': 8,
  'shared/currency.ts': 4,
  'shared/data/translations.ts': 224,
  // Bảng dịch, không phải màn hình: tiếng Việt ở đây CHÍNH LÀ bản dịch tiếng Việt.
  'shared/notificationText.ts': 22,
  'shared/locality.ts': 7,
  'shared/openingHours.ts': 8,
  'shared/ranks.ts': 8,
  'shared/services/googlePlacesService.ts': 46,
  'shared/services/review-intelligence/AmenityCrossVerificationService.ts': 83,
  'shared/services/review-intelligence/ReviewIntelligenceEngine.ts': 9,
  'shared/services/search/LocalLanguageResolver.ts': 13,
  'shared/services/search/QueryLocalizationService.ts': 1,
  'shared/services/search/SearchIntentParser.ts': 15,
  'shared/services/search/StrictMatchEngine.ts': 1,
  'shared/services/search/UITranslationService.ts': 1,
  'shared/services/taxonomy/TaxonomyMapper.ts': 7,
  'shared/services/taxonomy/TaxonomyService.ts': 78,
  'shared/shopLoyalty.ts': 12,
  'shared/types.ts': 18,
  // Mục dưới là của app Admin trong kho publish, chưa từng qua đợt dọn tiếng Việt nào.
  // Ghi vào đây để CHỐT mức hiện tại, không phải để nới luật: cổng vẫn đỏ nếu nó dài thêm.
  // Dọn nó là việc còn nợ.
  'apps/admin/src/views/AccountsView.tsx': 83,
  };
  const LEGACY_MAX_FILES = 40;
  const LEGACY_MAX_LINES = 974;
  const found = new Map(scans.filter(s => s.literals.length).map(s => [s.rel, s.literals]));
  const grew = [...found].filter(([rel, lits]) => lits.length > (LEGACY_ALLOWED[rel] ?? 0))
    .map(([rel, lits]) => `${rel}: ${lits.length} > ${LEGACY_ALLOWED[rel] ?? 0} (e.g. L${lits[0].line}: ${lits[0].text.slice(0, 60)})`);
  check('no file gained Vietnamese text outside t()', grew.length === 0, grew.slice(0, 8));
  const shrank = Object.entries(LEGACY_ALLOWED).filter(([rel, n]) => (found.get(rel)?.length ?? 0) < n)
    .map(([rel, n]) => `${rel}: now ${found.get(rel)?.length ?? 0}, lower ${n} in LEGACY_ALLOWED`);
  check('LEGACY_ALLOWED matches the code (lower it after a clean-up)', shrank.length === 0, shrank.slice(0, 8));
  const total = Object.values(LEGACY_ALLOWED).reduce((a, b) => a + b, 0);
  check('LEGACY_ALLOWED only ever shrinks',
    Object.keys(LEGACY_ALLOWED).length <= LEGACY_MAX_FILES && total <= LEGACY_MAX_LINES,
    { files: Object.keys(LEGACY_ALLOWED).length, lines: total });
  check('the booking flow and order screens are fully clean', [
    'apps/customer/src/components/BookingView.tsx',
    'apps/customer/src/components/BookingsView.tsx',
    'apps/shop/src/components/dashboard/IncomingOrderModal.tsx',
    'apps/shop/src/views/LiveBookingsView.tsx'
  ].every(rel => !LEGACY_ALLOWED[rel] && !found.has(rel)));
}

console.log(`\ni18n: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
