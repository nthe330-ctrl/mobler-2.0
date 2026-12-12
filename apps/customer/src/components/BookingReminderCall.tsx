/**
 * "Sắp tới giờ hẹn" — shown the way a phone shows an incoming call.
 *
 * A line in the notification list is easy to walk past, and the thing it is about is a
 * table someone is holding for you that will be released if you do not turn up. So this
 * one notification takes the whole screen.
 *
 * What it is NOT: a timer, and not an invention. It appears only when the SERVER has
 * written a `booking_reminder` notification — `sendDueReminders()` in backend/server/
 * noShow.ts, once per booking, 30 minutes before the agreed time, recorded on the
 * booking as `reminded_at` so it can never fire twice. Nothing here decides when a
 * reminder is due; this screen only presents one that already exists.
 *
 * Choices made with the shop owner:
 *   - silent: no sound, no vibration
 *   - auto-dismisses after one minute, falling back to the ordinary notification list
 *   - "Hủy bỏ đơn" asks once before cancelling, because a misplaced tap loses the table
 */
import { useEffect, useRef, useState } from 'react';
import { CalendarClock, X, Loader2 } from 'lucide-react';
import { api } from '../services/api';
import { useTheme } from '@shared/context/ThemeContext';
import { useLanguage } from '@shared/context/LanguageContext';
import { useNotifications, type NotificationItem } from '../hooks/useNotifications';

/** How long the full screen stays before folding back into the inbox. */
const AUTO_DISMISS_MS = 60_000;

/**
 * A breath between two reminders.
 *
 * Someone can have two bookings coming due minutes apart, and both deserve the screen —
 * they are two different tables. But cutting straight from one full screen to the next
 * reads as a glitch, and a tap meant for the first lands on the second. This is only
 * pacing between two screens; it decides nothing about the bookings themselves.
 */
const BETWEEN_CALLS_MS = 2_000;

/**
 * Reminders this device has already put on screen.
 *
 * Without it the same reminder would reappear on every refresh and every realtime event
 * until it was read, which is the opposite of "shows once, like a call". It is a
 * per-device convenience only — the notification itself lives on the server, and losing
 * this list simply means the screen shows once more. Wrapped because storage throws in
 * a private window.
 */
const SEEN_KEY = 'mobler_reminder_calls_seen';

function readSeen(): string[] {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(-50) : [];
  } catch {
    return [];
  }
}

function markSeen(id: string): void {
  try {
    const next = [...readSeen().filter(x => x !== id), id].slice(-50);
    localStorage.setItem(SEEN_KEY, JSON.stringify(next));
  } catch {
    /* A device that cannot remember shows the screen once more. Harmless. */
  }
}

export default function BookingReminderCall() {
  const { theme } = useTheme();
  const isLight = theme === 'light';
  const { t } = useLanguage();
  const { items, markRead, refresh } = useNotifications();

  const [active, setActive] = useState<NotificationItem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* Declared above the effects that use it: the auto-dismiss timer closes over it. */
  const close = () => {
    setActive(null);
    setConfirming(false);
    setError(null);
    setReady(false);
  };

  // Pick up a reminder the server has written and this device has not shown yet.
  useEffect(() => {
    if (active || !ready) return;
    const seen = readSeen();
    const next = items.find(
      n => (n.event === 'booking_reminder' || n.event === 'booking_due') && !!n.booking_id && !n.is_read && !seen.includes(n.id)
    );
    if (next) {
      markSeen(next.id);
      setActive(next);
      setConfirming(false);
      setError(null);
    }
  }, [items, active, ready]);

  // After one closes, hold the next back for a moment. See BETWEEN_CALLS_MS.
  useEffect(() => {
    if (ready) return;
    const id = setTimeout(() => setReady(true), BETWEEN_CALLS_MS);
    return () => clearTimeout(id);
  }, [ready]);

  // Folds back into the inbox on its own. Deliberately NOT marked read: the reminder is
  // still waiting in the list with its unread badge, which is what "tự thu nhỏ lại thành
  // thông báo thường" means.
  useEffect(() => {
    if (!active) return;
    timerRef.current = setTimeout(close, AUTO_DISMISS_MS);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
    };
  }, [active]);

  if (!active) return null;

  // "Tôi biết rồi" — the person has seen it, so it stops being unread.
  const acknowledge = async () => {
    const id = active.id;
    close();
    await markRead(id);
  };

  const cancelBooking = async () => {
    if (!active.booking_id || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api.cancelBooking(active.booking_id);
      await markRead(active.id);
      await refresh();
      close();
    } catch (err: any) {
      // The booking may have moved on since the reminder was written — the shop may have
      // marked the guest as arrived, or the hold may already have lapsed. Say so and
      // leave the screen up rather than pretending it worked.
      setError(err?.message || t('reminder.cancelFailed', 'Không hủy được lịch đặt. Vui lòng thử lại.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reminder-call-title"
      className="fixed inset-0 z-[120] flex flex-col items-center justify-center p-6 bg-black/85 backdrop-blur-xl animate-in fade-in"
    >
      <button
        type="button"
        onClick={close}
        aria-label={t('common.close', 'Đóng')}
        className="absolute top-5 right-5 w-10 h-10 rounded-full bg-white/15 border border-white/25 text-white flex items-center justify-center"
      >
        <X size={18} />
      </button>

      <div className="flex flex-col items-center text-center max-w-sm w-full animate-in zoom-in-95">
        <div className={`w-20 h-20 rounded-full flex items-center justify-center border-2 shadow-2xl mb-5 ${
          isLight ? 'bg-[#800020] border-red-300 text-white' : 'bg-[#1A1510] border-[#D4AF37] text-[#D4AF37]'
        }`}>
          <CalendarClock size={38} />
        </div>

        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-white/60 mb-2">
          {t('reminder.kicker', 'Mobler nhắc bạn')}
        </p>
        <h2 id="reminder-call-title" className="text-2xl font-bold text-white mb-2">
          {active.title}
        </h2>
        <p className="text-sm text-white/80 leading-relaxed">
          {active.message}
        </p>

        {error && (
          <p className="mt-4 w-full px-3 py-2 rounded-xl bg-rose-500/20 border border-rose-400/50 text-rose-100 text-xs font-semibold">
            {error}
          </p>
        )}

        {!confirming ? (
          <div className="w-full mt-8 space-y-3">
            <button
              type="button"
              onClick={acknowledge}
              className="w-full py-4 rounded-2xl font-bold text-sm text-white shadow-lg bg-gradient-to-r from-emerald-600 to-emerald-700 active:scale-[0.99] transition-transform"
            >
              {t('reminder.acknowledge', 'Tôi biết rồi')}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="w-full py-4 rounded-2xl font-bold text-sm text-rose-200 border border-rose-400/50 bg-rose-500/10 active:scale-[0.99] transition-transform"
            >
              {t('reminder.cancelBooking', 'Hủy bỏ đơn')}
            </button>
          </div>
        ) : (
          /* One question before the table is given away. */
          <div className="w-full mt-8 space-y-3">
            <p className="text-xs text-white/85 leading-relaxed px-2">
              {t('reminder.confirmCancel', 'Chắc chắn hủy? Bàn sẽ được mở lại cho khách khác và không giữ lại được.')}
            </p>
            <button
              type="button"
              onClick={cancelBooking}
              disabled={busy}
              className={`w-full py-4 rounded-2xl font-bold text-sm text-white shadow-lg bg-gradient-to-r from-rose-600 to-rose-700 flex items-center justify-center gap-2 ${
                busy ? 'opacity-80 cursor-wait' : 'active:scale-[0.99] transition-transform'
              }`}
            >
              {busy && <Loader2 size={16} className="animate-spin" />}
              {busy ? t('reminder.cancelling', 'Đang hủy…') : t('reminder.confirmCancelYes', 'Đúng, hủy đơn')}
            </button>
            <button
              type="button"
              onClick={() => { setConfirming(false); setError(null); }}
              disabled={busy}
              className="w-full py-4 rounded-2xl font-bold text-sm text-white/90 border border-white/30 bg-white/10"
            >
              {t('reminder.keepBooking', 'Không, giữ bàn')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
