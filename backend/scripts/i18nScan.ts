/**
 * Source scanning shared by the i18n gate (i18n-test.ts) and by anyone measuring leaks by hand:
 *
 *   npx tsx scripts/i18nScan.ts            summary per file
 *   npx tsx scripts/i18nScan.ts lit        every Vietnamese line outside t()
 *   npx tsx scripts/i18nScan.ts missing    every t('key') a language lacks
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRANSLATIONS } from '../../shared/context/LanguageContext';

export const REPO = fileURLToPath(new URL('../../', import.meta.url));
export const LANGS = ['vi', 'en', 'zh-TW', 'th'] as const;
export const DIACRITIC = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

/** Every app the user sees, plus the code they share. */
export const SCAN_ROOTS = ['apps/customer/src', 'apps/shop/src', 'apps/admin/src', 'shared'];

/** Files that ARE the translations or the canonical stored values, not screens. */
const NOT_SCREENS = /LanguageContext\.tsx$|shopTranslations\.ts$|menuOptions\.ts$|tableName\.ts$|orderItem\.ts$|\/data\.ts$|\.test\.tsx?$/;

export function listSources(): string[] {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(name => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === 'node_modules' || name === 'dist' ? [] : walk(full);
    return /\.tsx?$/.test(name) ? [full] : [];
  });
  return SCAN_ROOTS.flatMap(r => walk(join(REPO, r)))
    .map(f => relative(REPO, f).replace(/\\/g, '/'))
    .filter(rel => !NOT_SCREENS.test(rel));
}

/** Blank comments, keeping strings and line numbers (see the long note in i18n-test.ts). */
export function stripComments(text: string): string {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (quote) {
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

/** Blank `// i18n-exempt-start: why` … `// i18n-exempt-end` regions. Returns null if unclosed. */
export function stripExempt(text: string): string | null {
  let inside = false;
  const out = text.split('\n').map(line => {
    if (/i18n-exempt-start/.test(line)) { inside = true; return ''; }
    if (/i18n-exempt-end/.test(line)) { inside = false; return ''; }
    return inside ? '' : line;
  });
  return inside ? null : out.join('\n');
}

/** The fallback argument of t('key', 'fallback') is a fallback, not on-screen text. */
const T_FALLBACK = /\bt\(\s*(['"`])[^'"`]*\1\s*,\s*(['"`])((?:\\.|(?!\2)[^\\])*)\2/g;

export interface FileScan {
  rel: string;
  /** Vietnamese outside comments, exempt regions and t() fallbacks. */
  literals: { line: number; text: string }[];
  /** t('key') calls whose key some language lacks. */
  missing: { line: number; key: string; langs: string[] }[];
  unclosedExempt: boolean;
}

export function scanFile(rel: string, dict = TRANSLATIONS): FileScan {
  const raw = readFileSync(join(REPO, rel), 'utf8');
  const exempt = stripExempt(raw);
  const code = stripComments(exempt ?? raw);
  const lineOf = (at: number) => code.slice(0, at).split('\n').length;
  const missing: FileScan['missing'] = [];
  for (const m of code.matchAll(/\bt\(\s*['"]([A-Za-z0-9_.-]+)['"]/g)) {
    const langs = LANGS.filter(l => !dict[l]?.[m[1]]);
    if (langs.length) missing.push({ line: lineOf(m.index!), key: m[1], langs });
  }
  const literals: FileScan['literals'] = [];
  code.replace(T_FALLBACK, s => s.replace(/[^\n]/g, ' ')).split('\n').forEach((line, i) => {
    if (DIACRITIC.test(line)) literals.push({ line: i + 1, text: line.trim().slice(0, 120) });
  });
  return { rel, literals, missing, unclosedExempt: exempt === null };
}

if (process.argv[1] && /i18nScan\.ts$/.test(process.argv[1])) {
  const mode = process.argv[2] || 'summary';
  const scans = listSources().map(rel => scanFile(rel));
  if (mode === 'missing') {
    for (const s of scans) for (const m of s.missing) console.log(`${s.rel}:${m.line} ${m.key} [${m.langs}]`);
  } else if (mode === 'lit') {
    for (const s of scans.filter(s => s.literals.length)) {
      console.log(`== ${s.rel} (${s.literals.length})`);
      for (const l of s.literals) console.log(`${l.line}: ${l.text}`);
    }
  } else {
    const withLit = scans.filter(s => s.literals.length).sort((a, b) => b.literals.length - a.literals.length);
    console.log('missing keys:', scans.reduce((n, s) => n + s.missing.length, 0));
    console.log('Vietnamese lines outside t():', withLit.reduce((n, s) => n + s.literals.length, 0), 'in', withLit.length, 'files');
    for (const s of withLit) console.log(String(s.literals.length).padStart(4), s.rel);
  }
}
