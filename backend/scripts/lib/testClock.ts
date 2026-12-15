/**
 * TEST ONLY. Missions read the real scan time on the shop's clock (red-team B1), and suites that
 * spawn the server cannot fake the clock. A shop on this fixed-offset zone reads hour `h` right now,
 * so a scan made now is a dawn (6) or night (23) scan there.
 * shortcut: a suite that crosses the top of an hour mid-run may see the next hour; rerun if so.
 */
export function zoneAt(h: number, now = new Date()): string {
  const off = (((h - now.getUTCHours()) % 24) + 24) % 24;
  const o = off > 14 ? off - 24 : off;
  return o === 0 ? 'Etc/GMT' : `Etc/GMT${o > 0 ? '-' : '+'}${Math.abs(o)}`; // Etc/GMT signs are inverted
}
