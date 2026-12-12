/**
 * One Server-Sent Events stream per page, shared by every screen that needs it.
 *
 * `connectRealtime` opens a connection per call, and five separate screens call it
 * (App, BookingsView, BookingView, ProfileView, useNotifications). Whichever of them
 * happen to be mounted together each hold their own `EventSource`, so a single open tab
 * was observed holding three — three ticket requests, three streams the server must keep
 * alive and fan every event out to, multiplied by every guest with the app open.
 *
 * This hub keeps exactly one connection and fans events out in the browser instead. It is
 * deliberately not a React hook: the connection has to outlive any one component, and
 * `subscribeRealtime` keeps the same shape and the same unsubscribe contract as
 * `connectRealtime`, so a call site changes by its import alone.
 *
 * What a subscriber must accept in return: it receives EVERY event on the shared stream,
 * not only the topics it asked for. Every existing call site already filters by event name
 * (and by `shop_id` where it matters), which is what makes the swap safe. There is no
 * privacy cost — one stream serves one signed-in person in one tab, which is exactly who
 * each separate stream was serving before.
 */

import { HttpClient } from './http';
import { connectRealtime, RealtimeStatus } from './realtime';

export interface RealtimeSubscription {
  /** Authenticated client — when any subscriber supplies one, private topics are subscribed. */
  http?: HttpClient;
  /** Public availability topics to watch (shop ids). */
  watchShops?: string[];
  /** Shop app: restrict private topics to these shops. */
  shops?: string[];
  onEvent: (event: string, data: any) => void;
  onStatus?: (status: RealtimeStatus) => void;
}

const subscribers = new Set<RealtimeSubscription>();

let stopCurrent: (() => void) | null = null;
/** The topic set the live connection was opened with, so we only reconnect when it changes. */
let currentKey = '';
/** Last status seen, replayed to a subscriber that arrives mid-connection. */
let lastStatus: RealtimeStatus = 'connecting';
let applyTimer: ReturnType<typeof setTimeout> | null = null;

/** The union of what every current subscriber wants, plus a key that identifies it. */
function desired() {
  const watch = new Set<string>();
  const shops = new Set<string>();
  let http: HttpClient | undefined;
  for (const sub of subscribers) {
    sub.watchShops?.forEach(id => watch.add(id));
    sub.shops?.forEach(id => shops.add(id));
    if (!http && sub.http) http = sub.http;
  }
  const watchShops = [...watch].sort();
  const shopIds = [...shops].sort();
  return {
    http,
    watchShops,
    shops: shopIds,
    key: `${http ? 'auth' : 'anon'}|${watchShops.join(',')}|${shopIds.join(',')}`
  };
}

function apply() {
  applyTimer = null;

  if (subscribers.size === 0) {
    stopCurrent?.();
    stopCurrent = null;
    currentKey = '';
    return;
  }

  const want = desired();
  // Already connected to exactly these topics: leave the stream alone. Without this check
  // every mount and unmount would tear down a working connection and ask for a new ticket.
  if (stopCurrent && want.key === currentKey) return;

  stopCurrent?.();
  currentKey = want.key;
  stopCurrent = connectRealtime({
    http: want.http,
    watchShops: want.watchShops.length ? want.watchShops : undefined,
    shops: want.shops.length ? want.shops : undefined,
    onEvent: (event, data) => {
      // Snapshot first: a handler may unsubscribe, and one that throws must not stop the rest.
      for (const sub of [...subscribers]) {
        try {
          sub.onEvent(event, data);
        } catch {
          // A screen's own failure is its own problem; the stream keeps serving the others.
        }
      }
    },
    onStatus: status => {
      lastStatus = status;
      for (const sub of [...subscribers]) {
        try {
          sub.onStatus?.(status);
        } catch {
          /* as above */
        }
      }
    }
  });
}

/**
 * Coalesce changes within a tick.
 *
 * React commits several components' effects together, so subscribing eagerly would open a
 * connection for the first screen and immediately replace it for the next. Deferring means
 * four screens mounting in one commit produce one connection.
 */
function schedule() {
  if (applyTimer) return;
  applyTimer = setTimeout(apply, 0);
}

/**
 * Join the shared stream. Returns a function that leaves it; the connection closes once the
 * last subscriber is gone. Drop-in replacement for `connectRealtime`.
 */
export function subscribeRealtime(sub: RealtimeSubscription): () => void {
  subscribers.add(sub);
  // A screen opening while the stream is already live would otherwise sit on 'connecting'
  // until the next status change, which for a healthy connection may be never.
  if (stopCurrent) sub.onStatus?.(lastStatus);
  schedule();

  let left = false;
  return () => {
    if (left) return;
    left = true;
    subscribers.delete(sub);
    schedule();
  };
}

/** How many streams are actually open (0 or 1). Exposed so a test can assert it. */
export function realtimeConnectionCount(): number {
  return stopCurrent ? 1 : 0;
}
