/**
 * Notification text check (no server).   npm run test:notif-i18n
 *
 * Pins down: every NotificationEvent has a title and message in all four languages, every
 * language uses the same placeholders and selector variants as Vietnamese (so no param is
 * silently dropped in one language), old notifications without an event keep their stored
 * text, and guest-typed text can never be expanded as a template.
 */
import { NEEDS_NATIVE_REVIEW, NOTIFICATION_EVENTS, NOTIFICATION_TEXT, renderNotification } from '../../shared/notificationText';

let passed = 0, failed = 0;
function check(name: string, cond: unknown, extra?: unknown) {
  if (cond) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}`, extra ?? ''); }
}

const LANGS = ['vi', 'en', 'zh-TW', 'th'] as const;
type T = { title: string; message: string; parts?: Record<string, Record<string, string>> };
const slots = (t: T) => {
  const all = [t.title, t.message, ...Object.values(t.parts || {}).flatMap(v => Object.values(v))].join(' ');
  return [...new Set([...all.matchAll(/\{(_?\w+)\}/g)].map(m => m[1]))].sort().join(',');
};
const variants = (t: T) => Object.entries(t.parts || {}).map(([k, v]) => `${k}:${Object.keys(v).sort()}`).sort().join(';');

console.log('\nEvery event, every language');
for (const ev of NOTIFICATION_EVENTS) {
  const byLang = NOTIFICATION_TEXT[ev] as Record<string, T>;
  for (const lang of LANGS) {
    const t = byLang[lang];
    check(`${ev} [${lang}] has title and message`, !!t?.title.trim() && !!t?.message.trim());
    if (lang === 'vi' || !t) continue;
    check(`${ev} [${lang}] same placeholders as vi`, slots(t) === slots(byLang.vi), { [lang]: slots(t), vi: slots(byLang.vi) });
    check(`${ev} [${lang}] same selector variants as vi`, variants(t) === variants(byLang.vi));
  }
}

console.log('\nRendering');
const n = { event: 'shop_booking_cancelled', params: { guest: 'An', time: '19:00', minutes: 30, _when: 'before', _reason: 'has', reason: 'Kẹt xe {_when}' } };
check('vi text matches the wording the server used to hard-code',
  renderNotification(n, 'vi').message === 'An đã hủy lịch 19:00 — trước giờ hẹn 30 phút. Bàn đã được mở lại. Lý do khách ghi: "Kẹt xe {_when}"',
  renderNotification(n, 'vi').message);
check('guest text is inserted verbatim, never expanded as a template', renderNotification(n, 'en').message.endsWith('"Kẹt xe {_when}"'));
check('absent selector renders nothing (no table)', !renderNotification(n, 'en').message.includes('('));
check('language switch re-words the same record', renderNotification(n, 'en').title === 'Guest cancelled' && renderNotification(n, 'th').title !== 'Guest cancelled');
check('selector in title (auto-confirm)', renderNotification({ event: 'shop_booking_new', params: { _auto: 'yes' } }, 'en').title === 'New booking auto-confirmed');
check('unknown language falls back to vi', renderNotification({ event: 'booking_arrived', params: { shop: 'X' } }, 'fr').title === 'Đã nhận bàn');
const old = { title: 'Tiêu đề cũ', message: 'Nội dung cũ' };
check('old notification without event keeps its stored text', JSON.stringify(renderNotification(old, 'en')) === JSON.stringify(old));
check('event from a newer server keeps its stored text', renderNotification({ ...old, event: 'not_yet_known' }, 'en').title === 'Tiêu đề cũ');

console.log(`\nAwaiting native review (${NEEDS_NATIVE_REVIEW.length}): ` +
  [...new Set(NEEDS_NATIVE_REVIEW.map(r => r.language))].map(l => `${l} × ${NEEDS_NATIVE_REVIEW.filter(r => r.language === l).length}`).join(', '));
console.log(`\nnotif-i18n: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
