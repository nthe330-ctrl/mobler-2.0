/**
 * The guest's notification inbox — one source, read from the server.
 *
 * Why this hook exists: the home screen's bell used to open a panel fed by a hard-coded
 * array of three notifications ("…đã được xác nhận", "Thám Hiểm Gia đã bình luận",
 * "Blanc. Cafe giảm 20%"), identical for every account and never changing, with a red
 * unread dot that was a static <span>. Meanwhile the backend was writing the real thing
 * all along — `notify()` fires on confirmed, rejected, cancelled, arrived, completed,
 * no_show and on the sweeper's expiry — and `GET /api/me/notifications` served it. Nobody
 * read it: the component that did was never mounted.
 *
 * So a guest whose booking hour passed, or whose shop answered, saw three frozen demo
 * lines and concluded nothing had happened.
 *
 * Everything that talks to that endpoint now goes through here, so there is one fetch,
 * one unread count and one place where read-state is written back.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLanguage } from '@shared/context/LanguageContext';
import { NotificationEvent, NotificationParams, renderNotification } from '@shared/notificationText';
import { api, http } from '../services/api';
import { subscribeRealtime } from '@shared/api/realtimeHub';
import { useAuth } from '../context/AuthContext';

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  type: string;
  is_read: boolean;
  created_at: string;
  /**
   * Set only on notifications the app has a dedicated screen for. The server writes
   * titles in Vietnamese, so matching on `title` would break on the first reword — this
   * is the stable handle. `booking_id` is what that screen's buttons act on.
   */
  event?: NotificationEvent;
  params?: NotificationParams;
  booking_id?: string;
}

/** Last language told to the server (web push is written in it), shared by every hook instance. */
let sentLanguage: string | null = null;

/** "12 phút trước", in the reader's language. */
export function timeAgo(iso: string, t: (k: string, f?: string) => string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return '';
  const mins = Math.max(0, Math.floor((Date.now() - parsed) / 60_000));
  if (mins < 1) return t('notif.justNow', 'vừa xong');
  if (mins < 60) return `${mins} ${t('notif.minutesAgo', 'phút trước')}`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ${t('notif.hoursAgo', 'giờ trước')}`;
  return `${Math.floor(hours / 24)} ${t('notif.daysAgo', 'ngày trước')}`;
}

export function useNotifications() {
  const { isAuthenticated } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);

  const refresh = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await api.getNotifications(50);
      setItems(res.notifications || []);
      setUnread(res.unread || 0);
    } catch {
      // An unreachable inbox is not worth interrupting anyone over; the next refresh
      // (realtime event, or coming back to the tab) tries again.
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) {
      setItems([]);
      setUnread(0);
      return;
    }
    refresh();
    // The realtime stream only reaches a screen that is open; the list above is what
    // someone who had closed the app comes back to. Both read the same records.
    const stop = subscribeRealtime({
      http,
      onEvent: (event) => {
        if (event === 'notification' || event === 'booking') refresh();
      }
    });
    const onFocus = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      stop();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [isAuthenticated, refresh]);

  const markRead = useCallback(async (id: string) => {
    setItems(prev => prev.map(n => (n.id === id ? { ...n, is_read: true } : n)));
    setUnread(u => Math.max(0, u - 1));
    try {
      const res = await api.markNotificationRead(id);
      setUnread(res.unread);
    } catch {
      // The optimistic update was a guess; the server is the record.
      refresh();
    }
  }, [refresh]);

  const markAllRead = useCallback(async () => {
    setItems(prev => prev.map(n => ({ ...n, is_read: true })));
    setUnread(0);
    try {
      await api.markAllNotificationsRead();
    } catch {
      refresh();
    }
  }, [refresh]);

  const { language } = useLanguage();
  useEffect(() => {
    if (!isAuthenticated) { sentLanguage = null; return; } // next sign-in, maybe another account
    if (sentLanguage === language) return;
    sentLanguage = language;
    http.put('/auth/profile', { language }).catch(() => { sentLanguage = null; });
  }, [isAuthenticated, language]);

  // Rendered here, not stored: switching language re-words notifications already received,
  // and a note with no `event` (written before events existed) keeps its stored text.
  const shown = useMemo(() => items.map(n => ({ ...n, ...renderNotification(n, language) })), [items, language]);

  return { items: shown, unread, refresh, markRead, markAllRead, isAuthenticated };
}
