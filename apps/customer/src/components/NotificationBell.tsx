/**
 * A floating inbox for the screens that have no bell of their own.
 *
 * The home screen carries its own bell inside its header; every other tab had none, so a
 * guest sitting on their bookings list when the shop answered saw nothing at all. This
 * renders on those screens (see App.tsx) and reads exactly the same records as the home
 * panel — the fetching, the unread count and the read-state writes all live in
 * hooks/useNotifications.ts, so the two can never drift apart.
 */
import { useEffect, useRef, useState } from 'react';
import { Bell, Check, X } from 'lucide-react';
import { useLanguage } from '@shared/context/LanguageContext';
import { useTheme } from '@shared/context/ThemeContext';
import { useNotifications, timeAgo } from '../hooks/useNotifications';

export default function NotificationBell() {
  const { t } = useLanguage();
  const { theme } = useTheme();
  const isLight = theme === 'light';
  const { items, unread, markRead, markAllRead, isAuthenticated } = useNotifications();

  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  // Clicking anywhere else closes the panel.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  if (!isAuthenticated) return null;

  return (
    <div ref={panelRef} className="fixed top-3 right-3 z-[60]">
      <button
        type="button"
        aria-label={t('notif.title', 'Thông báo')}
        onClick={() => setOpen(o => !o)}
        className={`relative w-10 h-10 rounded-full flex items-center justify-center shadow-lg liquid-glass liquid-refract transition ${
          isLight
            ? 'bg-white/90 border-slate-200 text-slate-700 hover:bg-white'
            : 'bg-[#1A1512]/90 border-[#3E3023] text-stone-200 hover:bg-[#241C17]'
        }`}
      >
        <Bell size={18} />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          className={`absolute right-0 mt-2 w-[min(88vw,22rem)] max-h-[70vh] overflow-y-auto rounded-2xl border shadow-2xl ${
            isLight ? 'bg-white border-slate-200' : 'bg-[#15110E] border-[#3E3023]'
          }`}
        >
          <div className={`sticky top-0 flex items-center justify-between px-4 py-3 border-b ${
            isLight ? 'bg-white border-slate-200' : 'bg-[#15110E] border-[#3E3023]'
          }`}>
            <strong className="text-sm">{t('notif.title', 'Thông báo')}</strong>
            <div className="flex items-center gap-2">
              {unread > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="text-[11px] font-semibold text-sky-600 hover:underline"
                >
                  {t('notif.markAll', 'Đánh dấu đã đọc hết')}
                </button>
              )}
              <button type="button" aria-label={t('common.close', 'Đóng')} onClick={() => setOpen(false)} className="opacity-60 hover:opacity-100">
                <X size={16} />
              </button>
            </div>
          </div>

          {items.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs opacity-60">
              {t('notif.empty', 'Chưa có thông báo nào')}
            </p>
          ) : (
            <ul>
              {items.map(n => (
                <li
                  key={n.id}
                  className={`px-4 py-3 border-b last:border-b-0 ${
                    isLight ? 'border-slate-100' : 'border-[#2A211B]'
                  } ${n.is_read ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-start gap-2">
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold">{n.title}</p>
                      <p className="mt-0.5 text-[11px] leading-relaxed opacity-80">{n.message}</p>
                      <p className="mt-1 text-[10px] opacity-50">{timeAgo(n.created_at, t)}</p>
                    </div>
                    {!n.is_read && (
                      <button
                        type="button"
                        aria-label={t('notif.markOne', 'Đánh dấu đã đọc')}
                        onClick={() => markRead(n.id)}
                        className="shrink-0 mt-0.5 opacity-50 hover:opacity-100"
                      >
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
