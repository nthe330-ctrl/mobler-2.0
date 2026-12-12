/**
 * One notification list for the whole shop app, however many bells are on screen.
 *
 * The dashboard renders the bell twice — once in the sidebar header (desktop) and once in
 * the mobile header — and CSS only hides one of them, it does not unmount it. With the
 * state inside the component that meant two independent copies of the same inbox: reading
 * a notification in one panel left the other still showing it as unread, because nothing
 * on the server broadcasts "this was read". Two screens showing different unread counts
 * for the same shop is exactly the second source of truth the project rules forbid.
 *
 * So the list lives here, at module scope, and every bell subscribes to it. One fetch, one
 * stream subscription, one count. The store is plain module state rather than React context
 * so the bells need no shared provider above them.
 */

import { useEffect, useMemo, useState } from 'react';
import { subscribeRealtime } from '@shared/api/realtimeHub';
import { useLanguage } from '@shared/context/LanguageContext';
import { NotificationParams, renderNotification } from '@shared/notificationText';
import { http } from '../../services/shopApi';

export interface ShopNotificationItem {
  id: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: string;
  /** Which notification this is; the text is rendered from it in the reader's language. */
  event?: string;
  params?: NotificationParams;
}

export interface ShopNotificationState {
  items: ShopNotificationItem[];
  unread: number;
}

let state: ShopNotificationState = { items: [], unread: 0 };
const listeners = new Set<(s: ShopNotificationState) => void>();

/** Reference count of mounted bells, so the stream and listeners are set up exactly once. */
let mounted = 0;
/** Last language told to the server (web push is written in it); one PUT per change, not per bell. */
let sentLanguage: string | null = null;
let teardown: (() => void) | null = null;

function emit(next: ShopNotificationState) {
  state = next;
  for (const fn of [...listeners]) fn(state);
}

async function refresh(): Promise<void> {
  try {
    const res = await http.get<{ notifications: ShopNotificationItem[]; unread: number }>(
      '/me/notifications?limit=50'
    );
    emit({ items: res.notifications || [], unread: res.unread || 0 });
  } catch {
    // An unreachable inbox must never interrupt someone running a shift.
  }
}

function start() {
  const stopStream = subscribeRealtime({
    http,
    onEvent: event => {
      if (event === 'notification' || event === 'booking') refresh();
    }
  });
  const onFocus = () => {
    if (document.visibilityState === 'visible') refresh();
  };
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onFocus);
  refresh();
  return () => {
    stopStream();
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onFocus);
  };
}

export async function markShopNotificationRead(id: string): Promise<void> {
  // Optimistic, then corrected by the server — the same shape the customer app uses.
  emit({
    items: state.items.map(n => (n.id === id ? { ...n, is_read: true } : n)),
    unread: Math.max(0, state.unread - 1)
  });
  try {
    const res = await http.post<{ unread: number }>(`/me/notifications/${id}/read`, {});
    emit({ ...state, unread: res.unread });
  } catch {
    // The optimistic update was a guess; the server is the record.
    refresh();
  }
}

export async function markAllShopNotificationsRead(): Promise<void> {
  emit({ items: state.items.map(n => ({ ...n, is_read: true })), unread: 0 });
  try {
    await http.post('/me/notifications/read-all', {});
  } catch {
    refresh();
  }
}

export function useShopNotifications(): ShopNotificationState {
  const [local, setLocal] = useState<ShopNotificationState>(state);
  const { language } = useLanguage();

  useEffect(() => {
    if (sentLanguage === language) return;
    sentLanguage = language;
    http.put('/auth/profile', { language }).catch(() => { sentLanguage = null; });
  }, [language]);

  useEffect(() => {
    listeners.add(setLocal);
    setLocal(state);
    mounted += 1;
    if (mounted === 1) teardown = start();
    return () => {
      listeners.delete(setLocal);
      mounted -= 1;
      if (mounted === 0) {
        teardown?.();
        teardown = null;
        sentLanguage = null; // the next dashboard mount may be another account
      }
    };
  }, []);

  // Rendered here, not stored: switching language re-words notifications already received.
  return useMemo(
    () => ({ ...local, items: local.items.map(n => ({ ...n, ...renderNotification(n, language) })) }),
    [local, language]
  );
}
