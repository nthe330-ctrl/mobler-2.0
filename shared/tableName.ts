/**
 * Server-stored table names look like "Bàn 2 (Bàn tròn)"; show them in the reader's language.
 * Names a shop typed itself don't match the pattern and are shown as typed.
 */
export function localizeTableName(name: string | null | undefined, t: (k: string, f: string) => string): string {
  const raw = String(name ?? '');
  const m = /^Bàn\s+(\d+)\s*\((.+)\)$/.exec(raw.trim());
  if (!m) return raw;
  const typeKey = ({ 'Bàn tròn': 'table.round', 'Bàn chữ nhật': 'table.rect', 'Ghế sofa': 'table.sofa' } as Record<string, string>)[m[2].trim()];
  const label = t('table.nPrefix', 'Bàn {n}').replace('{n}', m[1]);
  return typeKey ? `${label} (${t(typeKey, m[2])})` : label;
}
