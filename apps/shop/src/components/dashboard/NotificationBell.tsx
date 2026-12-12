/**
 * The shop's own inbox, reading the same durable notifications as the customer app.
 *
 * The live bookings board already chimes for anything that happens while someone is
 * watching it. This is for the rest of the time: the shift that just started, the
 * tablet that was asleep, the owner checking from a phone at home.
 */
import { useEffect, useRef, useState } from 'react';
import { Bell, Check, X } from 'lucide-react';
import { useShopI18n } from '../../i18n/useShopI18n';
import {
  useShopNotifications,
  markShopNotificationRead,
  markAllShopNotificationsRead
} from './useShopNotifications';

/**
 * "3 giờ trước" / "3 h ago". Takes the formatter rather than building the phrase, because
 * where the number sits in the sentence is the translator's decision, not this function's.
 */
function timeAgo(iso: string, tf: (key: string, vars?: Record<string, string | number>) => string, t: (key: string) => string): string {
  const mins = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 1) return t('shop.notif.justNow');
  if (mins < 60) return tf('shop.notif.minsAgo', { count: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return tf('shop.notif.hoursAgo', { count: hours });
  return tf('shop.notif.daysAgo', { count: Math.floor(hours / 24) });
}

/**
 * Which edge the panel hangs from. The bell lives in the left sidebar, where a panel
 * anchored to its right edge runs off the left of the screen and loses its first inch of
 * text; `left` hangs it the other way so it opens into the page instead.
 */
export default function ShopNotificationBell({ align = 'right' }: { align?: 'left' | 'right' }) {
  const { t, tf } = useShopI18n();
  const [open, setOpen] = useState(false);
  // One list for every bell on screen — see useShopNotifications for why.
  const { items, unread } = useShopNotifications();
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        aria-label={t('shop.notif.aria')}
        onClick={() => setOpen(o => !o)}
        className="relative p-2 rounded-lg text-gray-600 hover:bg-gray-100"
      >
        <Bell size={20} />
        {unread > 0 && (
          <span className="absolute top-0.5 right-0.5 min-w-[17px] h-[17px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className={`absolute ${align === 'left' ? 'left-0' : 'right-0'} mt-2 w-[min(90vw,22rem)] max-h-[70vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white shadow-2xl z-50`}>
          <div className="sticky top-0 bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between">
            <strong className="text-sm text-gray-900">{t('shop.notif.title')}</strong>
            <div className="flex items-center gap-2">
              {unread > 0 && (
                <button type="button" onClick={markAllShopNotificationsRead} className="text-[11px] font-semibold text-sky-600 hover:underline">
                  {t('shop.notif.markAll')}
                </button>
              )}
              <button type="button" aria-label={t('shop.live.close')} onClick={() => setOpen(false)} className="text-gray-400 hover:text-gray-700">
                <X size={16} />
              </button>
            </div>
          </div>

          {items.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-gray-400">{t('shop.notif.empty')}</p>
          ) : (
            <ul>
              {items.map(n => (
                <li key={n.id} className={`px-4 py-3 border-b border-gray-100 last:border-b-0 ${n.is_read ? 'opacity-60' : ''}`}>
                  <div className="flex items-start gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-gray-900">{n.title}</p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-gray-600">{n.message}</p>
                      <p className="mt-1 text-[10px] text-gray-400">{timeAgo(n.created_at, tf, t)}</p>
                    </div>
                    {!n.is_read && (
                      <button type="button" aria-label={t('shop.notif.markOne')} onClick={() => markShopNotificationRead(n.id)} className="shrink-0 mt-0.5 text-gray-300 hover:text-gray-700">
                        <Check size={14} />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
