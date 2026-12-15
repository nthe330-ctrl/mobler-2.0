import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell, BellRing, CalendarDays, ChevronLeft, ChevronRight, Clock, Coffee,
  Phone, RefreshCw, StickyNote, Users, X, CheckCheck, Armchair, ScanLine, MessageCircleQuestion
} from 'lucide-react';
import { CoffeeShop } from '@shared/types';
import {
  AvailabilityResponse, BookingDTO, BookingStatus,
  canNudge, isActiveBooking, slotsOverlap, timeToMinutes, toIsoDate, TABLE_CHANGE_REASONS, TableChangeReason
} from '@shared/booking';
import { RealtimeStatus } from '@shared/api/realtime';
import { subscribeRealtime } from '@shared/api/realtimeHub';
import { http, shopApi } from '../services/shopApi';
import { useShopAuth } from '../context/ShopAuthContext';
import TableBoard from '../components/dashboard/TableBoard';
import IncomingOrderModal from '../components/dashboard/IncomingOrderModal';
import QrScannerModal from '../components/dashboard/QrScannerModal';
import { useMoney } from '../hooks/useMoney';
import { localizeTableName } from '@shared/tableName';
import { orderItemOptions } from '@shared/orderItem';
import { useShopI18n } from '../i18n/useShopI18n';
import { useApiError } from '../i18n/apiError';

/**
 * How often the board re-checks the server by itself, as a safety net under the live
 * stream — not as a replacement for it.
 *
 * The stream (SSE) is still the primary path and arrives in milliseconds; these timers
 * exist for when it is down or has died without saying so, which is exactly the failure
 * that leaves a shop staring at a stale board until someone presses reload.
 *
 * Deliberately NOT a fraction of a second. One booking board polling every 0.3s is 200
 * requests a minute, and `/merchant/shops/:id/bookings` computes each guest's reliability
 * by scanning the bookings table, so the work grows with the square of the booking count.
 * A handful of shops with the board open would be thousands of requests a minute against
 * a free-tier backend, to deliver data the stream already pushes faster. If a slower board
 * is ever wanted, raise these two numbers; do not lower them into the sub-second range.
 */
const POLL_WHEN_OFFLINE_MS = 5_000;
const POLL_WHEN_LIVE_MS = 30_000;

const STATUS_STYLE: Record<BookingStatus, string> = {
  pending: 'bg-amber-100 text-amber-800 border-amber-200',
  confirmed: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  arrived: 'bg-sky-100 text-sky-800 border-sky-200',
  completed: 'bg-gray-100 text-gray-600 border-gray-200',
  cancelled: 'bg-rose-50 text-rose-700 border-rose-200',
  rejected: 'bg-rose-50 text-rose-700 border-rose-200',
  no_show: 'bg-orange-50 text-orange-800 border-orange-300',
  expired: 'bg-slate-100 text-slate-700 border-slate-300'
};


function shiftDate(iso: string, days: number) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() + days);
  return toIsoDate(date);
}

function playChime() {
  try {
    const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
    const ctx = new Ctx();
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + i * 0.18 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.18 + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.18);
      osc.stop(ctx.currentTime + i * 0.18 + 0.32);
    });
  } catch {
    // audio not allowed yet
  }
}

interface Props {
  shop: CoffeeShop;
  onPendingCountChange?: (count: number) => void;
  /** Walk-ins are rung up at the till, on the table they sit at. */
  onOpenTill?: (tableId: string) => void;
  /** False while the shop is on another screen: the page hides, but the bell and the incoming-booking call keep working. */
  visible?: boolean;
}

/** A new booking, or a booking the guest asked to change: both wait on the shop's answer. */
const needsAnswer = (b: BookingDTO) => b.status === 'pending' || b.change_request?.status === 'pending';
/** One ring per new booking and one per edit the guest sends. */
const announceKey = (b: BookingDTO) => b.change_request?.status === 'pending' ? `${b.id}:${b.change_request.requested_at}` : b.id;

export default function LiveBookingsView({ shop, onPendingCountChange, onOpenTill, visible = true }: Props) {
  const { money } = useMoney();
  const { t, tf, language, fmtDate, num, statusLabel } = useShopI18n();
  const apiError = useApiError();
  const { replaceShop } = useShopAuth();
  /*
    Starts from this device's date because nothing better is known yet, and is corrected
    to the shops' date the moment the first load answers — a shop whose computer sits in
    another timezone from SHOP_TIMEZONE would otherwise open on the wrong day near
    midnight and see an empty board. Only the FIRST load does this: once anyone has
    stepped to another day, the day they chose is the day they keep.
  */
  const [date, setDate] = useState<string>(toIsoDate(new Date()));
  const dateWasChosen = useRef(false);
  const [clock, setClock] = useState<{ today: string; now: string } | null>(null);
  const [bookings, setBookings] = useState<BookingDTO[]>([]);
  /** Credit score per customer (shop-only). Refreshed by the board load and by live `credit` events. */
  const [credit, setCredit] = useState<Record<string, number>>({});
  // Guests who cancelled 2+ times in their account's first 5 days (owner 15/12/2026).
  const [suspects, setSuspects] = useState<Set<string>>(new Set());
  const [reporting, setReporting] = useState<{ id: string; note: string; error?: string | null } | null>(null);
  const [reported, setReported] = useState<Set<string>>(new Set());
  const sendReport = async () => {
    if (!reporting?.note.trim()) return;
    try {
      await shopApi.reportBooking(reporting.id, reporting.note.trim());
      setReported(prev => new Set(prev).add(reporting.id));
      setReporting(null);
      showToast(t('shop.live.reportSent'), 'new');
    } catch (err: any) {
      setReporting(r => r && { ...r, error: apiError(err) });
    }
  };
  const [tables, setTables] = useState<AvailabilityResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<RealtimeStatus>('connecting');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: 'new' | 'info' | 'error' } | null>(null);
  const [flashIds, setFlashIds] = useState<Set<string>>(new Set());
  const [showClosed, setShowClosed] = useState(false);
  const [notifyPermission, setNotifyPermission] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  const today = clock?.today || toIsoDate(new Date());

  /*
    The shops' clock, kept ticking between loads.
  
    `clock` arrives with each booking list and is the SERVER's reading, in the shops'
    timezone — the only clock any deadline in Mobler is measured against. It would
    otherwise stand still until the next load, and the window that lights the "ask the
    guest" button opens exactly at a booking's time, so the button would only appear
    after a manual refresh.
  
    So the base is the server's reading and only the ELAPSED time comes from this
    browser, which is safe: a device may have the wrong timezone or a wrong date, but it
    can count a passing minute. `tick` just forces a re-render twice a minute.
  */
  const [tick, setTick] = useState(0);
  const clockAtRef = useRef<number>(Date.now());
  useEffect(() => { clockAtRef.current = Date.now(); }, [clock]);
  useEffect(() => {
    const id = setInterval(() => setTick(x => x + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  const liveClock = useMemo(() => {
    if (!clock) return null;
    void tick;
    const elapsed = Math.floor((Date.now() - clockAtRef.current) / 60_000);
    const mins = (timeToMinutes(clock.now) + elapsed) % 1440;
    return {
      today: clock.today,
      now: `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
    };
  }, [clock, tick]);
  const dateRef = useRef(date);
  dateRef.current = date;

  const showToast = (text: string, tone: 'new' | 'info' | 'error' = 'info') => {
    setToast({ text, tone });
    window.setTimeout(() => setToast(prev => (prev?.text === text ? null : prev)), 6000);
  };

  const loadTables = useCallback(async () => {
    try {
      setTables(await shopApi.getTables(shop.id, dateRef.current));
    } catch {
      // keep previous board
    }
  }, [shop.id]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [b, board] = await Promise.all([shopApi.getBookings(shop.id, date), shopApi.getTables(shop.id, date)]);
      setBookings(b.bookings);
      setCredit(Object.fromEntries(Object.entries(b.reliability || {}).flatMap(([id, r]) => (r.creditScore == null ? [] : [[id, r.creditScore]]))));
      setSuspects(new Set(Object.entries(b.reliability || {}).filter(([, r]) => r.suspected).map(([id]) => id)));
      setClock(b.clock);
      if (!dateWasChosen.current && b.clock?.today && b.clock.today !== dateRef.current) {
        dateWasChosen.current = true;
        setDate(b.clock.today);
      }
      setTables(board);
      setError(null);
    } catch (err: any) {
      setError(apiError(err) || t('shop.live.loadFailed'));
    } finally {
      setLoading(false);
    }
    // `apiError` changes only when the language does, exactly like `t` above, so listing
    // it adds no extra loads.
  }, [shop.id, date, t, apiError]);

  useEffect(() => {
    load();
  }, [load]);

  // Language-dependent formatters, read through refs so the realtime subscription below
  // never has to re-run (and drop its stream) just because the staff switched language.
  // Declared here because the announcement helpers underneath use them.
  const tfRef = useRef(tf);
  tfRef.current = tf;
  const fmtDateRef = useRef(fmtDate);
  fmtDateRef.current = fmtDate;

  // Pending requests across all days (for the sidebar badge).
  const [pendingAll, setPendingAll] = useState<BookingDTO[]>([]);

  /**
   * Requests this screen has already announced, so a request is only ever rung once.
   *
   * The chime, the flash, the toast and the desktop notification used to live INSIDE the
   * realtime handler, which meant a shop only ever heard about a booking if the SSE stream
   * was delivering. Measured against a live tunnel on 07/11: the stream connects
   * (readyState OPEN) and then delivers nothing at all — not even the `ready` event the
   * server writes on the first byte — because the proxy in front buffers it. The polling
   * fallback kept the board correct, so the request DID appear within five seconds, but it
   * appeared in silence. A shop watching anything other than this screen never knew.
   *
   * So the announcement now hangs off the DATA arriving, by whichever route, and this set
   * keeps the two routes from ringing twice for the same request.
   */
  const announcedRef = useRef<Set<string>>(new Set());
  const seededRef = useRef(false);

  const announceNewBooking = useCallback((b: BookingDTO) => {
    const key = announceKey(b);
    if (announcedRef.current.has(key)) return;
    announcedRef.current.add(key);
    setFlashIds(prev => new Set(prev).add(b.id));
    window.setTimeout(() => setFlashIds(prev => { const n = new Set(prev); n.delete(b.id); return n; }), 8000);
    playChime();
    const when = { name: b.user_name, guests: b.guests, time: b.time, date: fmtDateRef.current(b.date) };
    showToast(tfRef.current('shop.live.newBookingToast', when), 'new');
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        new Notification(tfRef.current('shop.live.notifyTitle'), {
          body: tfRef.current('shop.live.notifyBody', when)
        });
      } catch {
        // ignore
      }
    }
  }, []);

  /**
   * Announce whatever is newly pending in a list that just arrived.
   *
   * The first list of a session only seeds the set: requests that were already waiting when
   * the screen opened are not news, and a shift starting to four chimes at once would teach
   * the staff to ignore the sound.
   */
  const announceFromList = useCallback((pending: BookingDTO[]) => {
    if (!seededRef.current) {
      seededRef.current = true;
      pending.forEach(b => announcedRef.current.add(announceKey(b)));
      return;
    }
    pending.forEach(b => announceNewBooking(b));
  }, [announceNewBooking]);

  const loadPendingAll = useCallback(async () => {
    try {
      const res = await shopApi.getBookings(shop.id);
      const pending = res.bookings.filter(needsAnswer);
      setPendingAll(pending);
      announceFromList(pending);
    } catch {
      // ignore
    }
  }, [shop.id, announceFromList]);
  useEffect(() => {
    loadPendingAll();
  }, [loadPendingAll]);

  /**
   * Re-read everything without touching the loading flag.
   *
   * `load()` flips `loading`, which is right for a deliberate reload and wrong for a timer:
   * a spinner blinking over the board every few seconds would make the staff distrust it.
   * A failed poll keeps the board that is already on screen rather than replacing it with
   * an error — the data the staff can see is still the data the shop had a moment ago.
   */
  const quietRefresh = useCallback(async () => {
    try {
      const [b, board, all] = await Promise.all([
        shopApi.getBookings(shop.id, dateRef.current),
        shopApi.getTables(shop.id, dateRef.current),
        shopApi.getBookings(shop.id)
      ]);
      setBookings(b.bookings);
      setCredit(Object.fromEntries(Object.entries(b.reliability || {}).flatMap(([id, r]) => (r.creditScore == null ? [] : [[id, r.creditScore]]))));
      setSuspects(new Set(Object.entries(b.reliability || {}).filter(([, r]) => r.suspected).map(([id]) => id)));
      setClock(b.clock);
      setTables(board);
      const pending = all.bookings.filter(needsAnswer);
      setPendingAll(pending);
      // The poll is the only route that still works when the stream is being buffered by
      // something between this browser and the server, so it has to be able to raise the
      // alarm too. announceFromList de-duplicates against whatever the stream announced.
      announceFromList(pending);
      setError(null);
    } catch {
      // keep whatever is on screen
    }
  }, [shop.id, announceFromList]);
  useEffect(() => {
    onPendingCountChange?.(pendingAll.length);
  }, [pendingAll.length]);

  // ----- Real-time subscription -----
  // The subscription is keyed on shop.id alone: re-running this effect tears down the SSE
  // connection and would drop events. So the language-dependent formatters used inside it
  // are read through refs — a staff member switching language keeps their live feed, and
  // the next toast is already in the new language.
  const handlers = useRef({ loadTables, loadPendingAll });
  handlers.current = { loadTables, loadPendingAll };
  // Through a ref for the same reason as the formatters: the subscription effect is keyed
  // on shop.id alone, and re-running it would tear down the stream.
  const announceRef = useRef(announceNewBooking);
  announceRef.current = announceNewBooking;
  useEffect(() => {
    return subscribeRealtime({
      http,
      shops: [shop.id],
      onStatus: setLive,
      onEvent: (event, data) => {
        if (event === 'ready') {
          handlers.current.loadTables();
          handlers.current.loadPendingAll();
        }
        if (event === 'credit' && data?.user_id) setCredit(prev => ({ ...prev, [data.user_id]: data.score }));
        if (event === 'booking' && data?.booking?.shop_id === shop.id) {
          const b: BookingDTO = data.booking;
          if (b.date === dateRef.current) {
            setBookings(prev => {
              const exists = prev.some(x => x.id === b.id);
              const next = exists ? prev.map(x => (x.id === b.id ? b : x)) : [...prev, b];
              return next.sort((x, y) => x.time.localeCompare(y.time));
            });
          }
          setPendingAll(prev => {
            const rest = prev.filter(x => x.id !== b.id);
            return needsAnswer(b) ? [...rest, b] : rest;
          });
          if (data.action === 'created') {
            // Same announcement the poll makes, so whichever route gets here first wins and
            // the other one stays quiet.
            announceRef.current(b);
          } else if (b.status === 'cancelled' && b.status_history?.at(-1)?.by === 'customer') {
            showToast(
              tfRef.current('shop.live.customerCancelled', {
                name: b.user_name,
                time: b.time,
                date: fmtDateRef.current(b.date)
              }),
              'info'
            );
          }
          handlers.current.loadTables();
        }
        if (event === 'table' || event === 'availability') handlers.current.loadTables();
      }
    });
  }, [shop.id]);

  /**
   * The safety net. Fast while the stream is not connected, slow while it says it is.
   *
   * A booking that arrives while the stream is down used to sit unseen until a human
   * pressed reload — the shop had no way to know it was missing anything, because a dead
   * stream looks exactly like a quiet evening.
   */
  useEffect(() => {
    const every = live === 'live' ? POLL_WHEN_LIVE_MS : POLL_WHEN_OFFLINE_MS;
    const id = window.setInterval(quietRefresh, every);
    return () => window.clearInterval(id);
  }, [live, quietRefresh]);

  /**
   * Coming back to the tab is the moment staleness matters most: the tablet was asleep,
   * the laptop lid was shut, and whatever the stream missed is missed for good.
   */
  useEffect(() => {
    const onBack = () => {
      if (document.visibilityState === 'visible') quietRefresh();
    };
    window.addEventListener('focus', onBack);
    document.addEventListener('visibilitychange', onBack);
    return () => {
      window.removeEventListener('focus', onBack);
      document.removeEventListener('visibilitychange', onBack);
    };
  }, [quietRefresh]);

  // Keep "now" fresh so the floor board reflects the current hour.
  useEffect(() => {
    const id = window.setInterval(loadTables, 60_000);
    return () => window.clearInterval(id);
  }, [loadTables]);

  const confirmNoShow = async (b: BookingDTO) => {
    setBusyId(b.id);
    try {
      const res = await shopApi.confirmNoShow(b.id);
      setBookings(prev => prev.map(x => (x.id === b.id ? res.booking : x)));
    } catch (err: any) {
      showToast(apiError(err) || t('shop.live.updateFailed'), 'error');
      load();
    } finally {
      setBusyId(null);
    }
  };

  /** "Bạn còn tới không?" — one per booking, inside the window canNudge() defines. */
  const askGuest = async (b: BookingDTO) => {
    setBusyId(b.id);
    try {
      const res = await shopApi.nudgeBooking(b.id);
      setBookings(prev => prev.map(x => (x.id === b.id ? res.booking : x)));
      showToast(t('shop.live.askedGuestToast'), 'info');
    } catch (err: any) {
      showToast(apiError(err) || t('shop.live.updateFailed'), 'error');
      load();
    } finally {
      setBusyId(null);
    }
  };

  const changeStatus = async (b: BookingDTO, status: BookingStatus) => {
    let note: string | undefined;
    // The incoming-order modal has an explicit Reject action. Do not put a
    // browser prompt between that click and the API request: embedded browsers
    // can suppress prompts, leaving the pending order stuck in the modal.
    if (status === 'cancelled') {
      const input = window.prompt(t('shop.live.cancelReasonPrompt'), t('shop.live.cancelReasonDefault'));
      if (input === null) return;
      note = input.trim() || t('shop.live.cancelReasonFallback');
    } else if (status === 'rejected') {
      note = t('shop.live.rejectNote');
    }
    setBusyId(b.id);
    try {
      const res = await shopApi.setBookingStatus(b.id, status, note);
      setBookings(prev => prev.map(x => (x.id === b.id ? res.booking : x)));
      setPendingAll(prev => prev.filter(x => x.id !== b.id).concat(needsAnswer(res.booking) ? [res.booking] : []));
      if (status === 'rejected') showToast(t('shop.live.rejectedToast'), 'info');
    } catch (err: any) {
      showToast(apiError(err) || t('shop.live.updateFailed'), 'error');
      load();
    } finally {
      setBusyId(null);
    }
  };

  // ----- Camera QR check-in: scanning is the ONLY way a confirmed booking becomes "arrived".
  // expectedId narrows the scan to one specific card; omitted for the header's walk-up scanner. -----
  const [scanner, setScanner] = useState<{ expectedId?: string } | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanBusy, setScanBusy] = useState(false);
  /** The guest's own table still has a party: offer to seat them at another free table. */
  const [elsewhere, setElsewhere] = useState<{ booking: BookingDTO; tableId: string } | null>(null);
  const [changing, setChanging] = useState<{ id: string; tableId: string; reason: TableChangeReason | ''; note: string; error?: string | null } | null>(null);
  const saveTableChange = async () => {
    if (!changing?.tableId || !changing.reason) return;
    try {
      const res = await shopApi.changeBookingTable(changing.id, changing.tableId, changing.reason, changing.note.trim());
      setBookings(prev => prev.map(x => (x.id === res.booking.id ? res.booking : x)));
      setPendingAll(prev => prev.map(x => (x.id === res.booking.id ? res.booking : x)));
      setChanging(null);
      showToast(tf('shop.live.tableChanged', { table: localizeTableName(res.booking.table_change?.to_name, t) }), 'new');
    } catch (err: any) {
      setChanging(c => c && { ...c, error: apiError(err) });
    }
  };

  const checkIn = async (found: BookingDTO, tableId?: string) => {
    const res = await shopApi.checkIn(found.id, scanner?.expectedId, tableId);
    setBookings(prev => prev.map(x => (x.id === found.id ? res.booking : x)));
    setPendingAll(prev => prev.filter(x => x.id !== found.id));
    setScanner(null);
    setElsewhere(null);
    showToast(tf('shop.live.scanOk', { name: found.user_name }), 'new');
  };
  const checkInElsewhere = async () => {
    if (!elsewhere?.tableId || scanBusy) return;
    setScanBusy(true);
    setScanError(null);
    try {
      await checkIn(elsewhere.booking, elsewhere.tableId);
    } catch (err: any) {
      setScanError(apiError(err));
    } finally {
      setScanBusy(false);
    }
  };

  const parseScannedCode = (raw: string) => {
    const trimmed = raw.trim();
    const m = /^MOBLER-BOOKING:(.+)$/i.exec(trimmed);
    return (m ? m[1] : trimmed).toUpperCase();
  };

  const handleScanDecode = async (raw: string) => {
    if (scanBusy) return;
    const code = parseScannedCode(raw);
    setScanBusy(true);
    setScanError(null);
    try {
      let found = [...bookings, ...pendingAll].find(x => x.id.toUpperCase() === code);
      if (!found) {
        const all = await shopApi.getBookings(shop.id);
        found = all.bookings.find(x => x.id.toUpperCase() === code);
      }
      if (!found) {
        setScanError(t('shop.live.scanInvalid'));
        return;
      }
      if (scanner?.expectedId && found.id !== scanner.expectedId) {
        setScanError(tf('shop.live.scanMismatch', { id: scanner.expectedId }));
        return;
      }
      if (found.status === 'pending') {
        setScanError(t('shop.live.scanNotConfirmed'));
        return;
      }
      if (found.status === 'arrived') {
        setScanError(tf('shop.live.scanAlreadyIn', { name: found.user_name }));
        return;
      }
      if (found.status !== 'confirmed') {
        setScanError(tf('shop.live.scanWrongStatus', { status: statusLabel(found.status) }));
        return;
      }
      // Quét mã thành công = mới tính là đã hoàn thành nhận bàn — không có đường tắt nào khác.
      const guest = found;
      try {
        await checkIn(guest);
      } catch (err: any) {
        if (err?.code === 'TABLE_IN_SESSION' || err?.code === 'TABLE_LOCKED' || err?.code === 'TABLE_REQUIRED') setElsewhere({ booking: guest, tableId: '' });
        throw err;
      }
    } catch (err: any) {
      setScanError(apiError(err) || t('shop.live.scanRetry'));
    } finally {
      setScanBusy(false);
    }
  };

  const toggleSetting = async (key: 'acceptingBookings' | 'autoConfirm') => {
    const current = shop.bookingSettings || { autoConfirm: false, acceptingBookings: true, slotDurationMin: 120 };
    try {
      const res = await shopApi.updateShop(shop.id, { bookingSettings: { ...current, [key]: !current[key] } });
      replaceShop(res.shop);
    } catch (err: any) {
      showToast(apiError(err) || t('shop.live.settingSaveFailed'), 'error');
    }
  };

  const enableNotifications = async () => {
    if (typeof Notification === 'undefined') return;
    setNotifyPermission(await Notification.requestPermission());
    playChime();
  };

  // ----- Derived data -----
  const dayBookings = useMemo(
    () => bookings.filter(b => b.status !== 'pending' && (showClosed || isActiveBooking(b.status))).sort((a, b) => a.time.localeCompare(b.time)),
    [bookings, showClosed]
  );
  const counts = useMemo(() => {
    const c: Record<string, number> = { pending: 0, confirmed: 0, arrived: 0, total: 0, guests: 0 };
    bookings.forEach(b => {
      c[b.status] = (c[b.status] || 0) + 1;
      if (isActiveBooking(b.status) || b.status === 'completed') {
        c.total += 1;
        c.guests += b.guests;
      }
    });
    return c;
  }, [bookings]);

  /** The guest's edit of a booking rings the same gate as a new booking. */
  const answerChange = async (b: BookingDTO, accept: boolean) => {
    setBusyId(b.id);
    try {
      const res = await shopApi.answerBookingChange(b.id, accept);
      setBookings(prev => prev.map(x => (x.id === b.id ? res.booking : x)));
      setPendingAll(prev => prev.filter(x => x.id !== b.id).concat(needsAnswer(res.booking) ? [res.booking] : []));
    } catch (err: any) {
      showToast(apiError(err) || t('shop.live.updateFailed'), 'error');
      load();
      loadPendingAll();
    } finally {
      setBusyId(null);
    }
  };

  const pendingSorted = [...pendingAll].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

  const boardTime = date === today ? clock?.now || '00:00' : '00:00';
  const tableBoard = useMemo(() => {
    if (!tables) return [];
    return tables.tables.map(t => {
      const upcoming = tables.reservations
        .filter(r => r.table_id === t.id && (date !== today || timeToMinutes(r.time) + tables.slot_duration_min > timeToMinutes(boardTime)))
        .sort((a, b) => a.time.localeCompare(b.time));
      let state: string = t.operational_status;
      if (state === 'available' && date === today && upcoming.some(r => slotsOverlap(r.time, boardTime, tables.slot_duration_min))) {
        state = 'reserved';
      }
      return { ...t, state, upcoming };
    });
  }, [tables, date, today, boardTime]);

  const renderCard = (b: BookingDTO) => {
            const isFlash = flashIds.has(b.id);
            const busy = busyId === b.id;
            return (
              <article
                key={b.id}
                className={`bg-white rounded-2xl border p-4 transition-all ${
                  isFlash ? 'border-amber-400 ring-4 ring-amber-200/70 shadow-lg' : b.status === 'pending' ? 'border-amber-300' : 'border-gray-200'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                  <div className="sm:w-20 shrink-0 flex sm:flex-col items-center sm:items-start gap-2 sm:gap-0">
                    <p className="text-xl font-black text-gray-900 tabular-nums">{b.time}</p>
                    {b.date !== date && <p className="text-[11px] font-bold text-amber-700">{fmtDate(b.date)}</p>}
                    <p className="text-[11px] font-semibold text-gray-500">{b.table_id?.toUpperCase()}</p>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-gray-900">{b.user_name}</p>
                      {credit[b.user_id] != null && (
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${credit[b.user_id] > 50 ? 'bg-gray-50 text-gray-600 border-gray-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
                          {tf('shop.live.credit', { score: credit[b.user_id] })}
                        </span>
                      )}
                      {suspects.has(b.user_id) && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-rose-600 text-white border-rose-700" title={t('shop.live.suspectedHint')}>{t('shop.live.suspected')}</span>
                      )}
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${STATUS_STYLE[b.status]}`}>{statusLabel(b.status)}</span>
                      {isFlash && <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-500 text-white">{t('shop.live.newBadge')}</span>}
                      <span className="text-[11px] font-mono text-gray-400">{b.id}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
                      <span className="flex items-center gap-1"><Users size={13} /> {tf('shop.live.guestsCount', { count: b.guests })}</span>
                      <span className="flex items-center gap-1"><Armchair size={13} /> {localizeTableName(b.table_name, t)}</span>
                      <a href={`tel:${b.user_phone}`} className="flex items-center gap-1 text-red-700 font-semibold"><Phone size={13} /> {b.user_phone}</a>
                    </div>
                    {b.note && <p className="mt-2 text-xs text-gray-700 bg-gray-50 rounded-lg px-2.5 py-1.5 flex gap-1.5"><StickyNote size={13} className="shrink-0 mt-0.5 text-gray-400" /> {b.note}</p>}
                    {b.order?.items?.length ? (
                      <details className="mt-2 text-xs text-gray-700">
                        <summary className="cursor-pointer font-semibold flex items-center gap-1.5">
                          <Coffee size={13} className="text-amber-600" />
                          {tf('shop.live.preorder', {
                            count: b.order.items.reduce((s, i) => s + i.quantity, 0),
                            // The booking's own currency, not today's setting: see BookingDTO.currency_code.
                            total: money(b.grand_total || b.order.total, b.currency_code)
                          })}
                        </summary>
                        <ul className="mt-1.5 pl-5 list-disc space-y-0.5">
                          {b.order.items.map((i, idx) => <li key={idx}>{i.quantity}× {i.name} <span className="text-gray-400">{orderItemOptions(i, language, t)}</span></li>)}
                        </ul>
                      </details>
                    ) : null}
                    {b.shop_note && <p className="mt-2 text-[11px] text-gray-500">{tf('shop.live.shopNote', { note: b.shop_note })}</p>}
                    {b.table_change && (
                      <p className={`mt-2 text-[11px] font-bold ${b.table_change.response === 'declined' ? 'text-rose-700' : b.table_change.response === 'accepted' ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {b.table_change.from_name} → {b.table_change.to_name} · {t(`shop.live.reason_${b.table_change.reason}`)} · {t(b.table_change.response === 'declined' ? 'shop.live.changeDeclined' : b.table_change.response === 'accepted' ? 'shop.live.changeAccepted' : 'shop.live.changePending')}
                      </p>
                    )}
                    {/* The guest's own edit, kept apart from a table move the shop proposed (the line above). */}
                    {b.change_request?.status === 'pending' && (
                      <p className="mt-2 text-[11px] font-bold text-sky-700">
                        {t('shop.incoming.changeKicker')}: {localizeTableName(b.table_name, t)} → {localizeTableName(b.change_request.table_name, t)} · {tf('shop.board.partyGuests', { n: b.change_request.guests })}
                      </p>
                    )}
                    {reporting?.id === b.id && (
                      <div className="mt-2 p-2.5 rounded-xl border border-rose-200 bg-rose-50 space-y-2 text-xs">
                        <p className="font-bold">{tf('shop.live.reportTitle', { guest: b.user_name })}</p>
                        <textarea value={reporting.note} onChange={e => setReporting({ ...reporting, note: e.target.value })} maxLength={1000} rows={2}
                          placeholder={t('shop.live.reportNote')} aria-label={t('shop.live.reportNote')} className="w-full rounded-lg border border-gray-200 px-2 py-1.5" />
                        {reporting.error && <p role="alert" className="text-rose-700">{reporting.error}</p>}
                        <div className="flex gap-2">
                          <button onClick={sendReport} disabled={!reporting.note.trim()}
                            className="rounded-lg bg-rose-700 text-white px-3 min-h-[40px] font-bold disabled:opacity-40">{t('shop.live.reportSend')}</button>
                          <button onClick={() => setReporting(null)} className="rounded-lg border border-gray-300 px-3 min-h-[40px] font-bold">{t('shop.live.close')}</button>
                        </div>
                      </div>
                    )}
                    {changing?.id === b.id && (
                      <div className="mt-2 p-2.5 rounded-xl border border-gray-200 bg-gray-50 space-y-2 text-xs">
                        <p className="font-bold">{tf('shop.live.changeTableTitle', { guest: b.user_name })}</p>
                        <div className="flex flex-wrap gap-2">
                          <select value={changing.tableId} onChange={e => setChanging({ ...changing, tableId: e.target.value })}
                            aria-label={t('shop.live.newTable')} className="flex-1 min-w-[8rem] rounded-lg border border-gray-200 px-2 min-h-[40px]">
                            <option value="">{t('shop.live.newTable')}</option>
                            {(tables?.tables || [])
                              .filter(tb => tb.id !== b.table_id && tb.operational_status !== 'locked' && tb.seats_max >= b.guests)
                              .map(tb => <option key={tb.id} value={tb.id}>{tb.code} · {tf('shop.board.partyGuests', { n: tb.seats_max })}</option>)}
                          </select>
                          <select value={changing.reason} onChange={e => setChanging({ ...changing, reason: e.target.value as TableChangeReason })}
                            aria-label={t('shop.live.changeReason')} className="flex-1 min-w-[8rem] rounded-lg border border-gray-200 px-2 min-h-[40px]">
                            <option value="">{t('shop.live.changeReason')}</option>
                            {TABLE_CHANGE_REASONS.map(r => <option key={r} value={r}>{t(`shop.live.reason_${r}`)}</option>)}
                          </select>
                        </div>
                        <input value={changing.note} onChange={e => setChanging({ ...changing, note: e.target.value })} maxLength={200}
                          placeholder={t('shop.live.changeNote')} aria-label={t('shop.live.changeNote')} className="w-full rounded-lg border border-gray-200 px-2 min-h-[40px]" />
                        {changing.error && <p role="alert" className="text-rose-700">{changing.error}</p>}
                        <div className="flex gap-2">
                          <button onClick={saveTableChange} disabled={!changing.tableId || !changing.reason}
                            className="rounded-lg bg-gray-900 text-white px-3 min-h-[40px] font-bold disabled:opacity-40">{t('shop.live.changeSave')}</button>
                          <button onClick={() => setChanging(null)} className="rounded-lg border border-gray-300 px-3 min-h-[40px] font-bold">{t('shop.live.close')}</button>
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="flex sm:flex-col gap-2 sm:w-36 shrink-0">
                    {reported.has(b.id) ? (
                      <span className="flex-1 px-3 py-2 rounded-xl border border-rose-200 text-rose-700 text-[11px] font-bold text-center">{t('shop.live.reported')}</span>
                    ) : reporting?.id !== b.id && (
                      <button onClick={() => setReporting({ id: b.id, note: '' })}
                        className="flex-1 px-3 py-2 rounded-xl border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold">{t('shop.live.report')}</button>
                    )}
                    {(b.status === 'pending' || b.status === 'confirmed') && changing?.id !== b.id && (
                      <button disabled={busy} onClick={() => setChanging({ id: b.id, tableId: '', reason: '', note: '' })}
                        className="flex-1 px-3 py-2 rounded-xl border border-gray-300 text-gray-700 hover:bg-gray-50 text-xs font-bold disabled:opacity-50">{t('shop.live.changeTable')}</button>
                    )}
                    {b.status === 'pending' && (
                      // The call-style IncomingOrderModal below is the ONLY way to accept/reject —
                      // this just reflects that a decision is pending, it isn't a second path.
                      <span className="flex-1 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 text-[11px] font-bold flex items-center justify-center gap-1.5">
                        <Phone size={13} className="animate-pulse" /> {t('shop.live.waitingConfirm')}
                      </span>
                    )}
                    {b.status === 'confirmed' && (
                      <>
                        <button
                          disabled={busy}
                          onClick={() => { setScanner({ expectedId: b.id }); setScanError(null); }}
                          className="flex-1 px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                        >
                          <ScanLine size={14} /> {t('shop.live.scanToCheckIn')}
                        </button>
                        {/*
                          Only while the table is genuinely still being held — the same
                          canNudge() the server decides with, so this button never offers
                          something the server will refuse. Once asked it stays visible,
                          greyed, as the record that the guest was asked.
                        */}
                        {b.nudged_at ? (
                          <span className="flex-1 px-3 py-2 rounded-xl bg-gray-100 border border-gray-200 text-gray-500 text-[11px] font-bold flex items-center justify-center gap-1.5">
                            <MessageCircleQuestion size={13} /> {t('shop.live.alreadyAsked')}
                          </span>
                        ) : liveClock && canNudge(b, shop.bookingSettings?.noShowGraceMin, liveClock) ? (
                          <button
                            disabled={busy}
                            onClick={() => askGuest(b)}
                            className="flex-1 px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <MessageCircleQuestion size={14} /> {t('shop.live.askGuest')}
                          </button>
                        ) : null}
                        <button disabled={busy} onClick={() => changeStatus(b, 'cancelled')} className="flex-1 px-3 py-2 rounded-xl border border-gray-300 text-gray-700 hover:bg-gray-50 text-xs font-bold disabled:opacity-50">{t('shop.live.cancelBooking')}</button>
                      </>
                    )}
                    {b.status === 'no_show' && b.status_history?.at(-1)?.by === 'system' && !b.no_show_confirmed_at && (
                      <button disabled={busy} onClick={() => confirmNoShow(b)} className="flex-1 px-3 py-2 rounded-xl border border-rose-300 text-rose-700 hover:bg-rose-50 text-xs font-bold disabled:opacity-50">{t('shop.live.confirmNoShow')}</button>
                    )}
                    {b.status === 'arrived' && (
                      <button disabled={busy} onClick={() => changeStatus(b, 'completed')} className="flex-1 px-3 py-2 rounded-xl bg-gray-900 hover:bg-black text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-50"><CheckCheck size={14} /> {t('shop.live.complete')}</button>
                    )}
                  </div>
                </div>
              </article>
            );
  };

  const accepting = shop.bookingSettings?.acceptingBookings !== false;
  const autoConfirm = !!shop.bookingSettings?.autoConfirm;

  return (
    <div>
      <div hidden={!visible} className="space-y-5 pb-10">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-black text-gray-900">{t('shop.live.title')}</h2>
            <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-full border ${
              live === 'live' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full ${live === 'live' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
              {live === 'live' ? 'LIVE' : t('shop.live.connecting')}
            </span>
          </div>
          <p className="text-sm text-gray-500 mt-1">{t('shop.live.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl border border-gray-200 bg-white">
            <button className="p-2 text-gray-600 hover:text-red-700" onClick={() => { dateWasChosen.current = true; setDate(d => shiftDate(d, -1)); }} aria-label={t('shop.live.prevDay')}><ChevronLeft size={18} /></button>
            <label className="flex items-center gap-1.5 px-2 text-sm font-bold text-gray-800">
              <CalendarDays size={15} className="text-red-600" />
              <input type="date" value={date} onChange={e => { if (e.target.value) { dateWasChosen.current = true; setDate(e.target.value); } }} className="bg-transparent focus:outline-none" />
            </label>
            <button className="p-2 text-gray-600 hover:text-red-700" onClick={() => { dateWasChosen.current = true; setDate(d => shiftDate(d, 1)); }} aria-label={t('shop.live.nextDay')}><ChevronRight size={18} /></button>
          </div>
          {date !== today && (
            <button onClick={() => { dateWasChosen.current = true; setDate(today); }} className="px-3 py-2 rounded-xl text-sm font-bold bg-red-600 text-white">{t('shop.live.today')}</button>
          )}
          <button onClick={() => { load(); loadPendingAll(); }} className="p-2.5 rounded-xl border border-gray-200 bg-white text-gray-600 hover:text-red-700" aria-label={t('shop.live.reload')}>
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
          {notifyPermission === 'default' && (
            <button onClick={enableNotifications} className="px-3 py-2 rounded-xl text-sm font-bold border border-gray-200 bg-white text-gray-700 flex items-center gap-1.5">
              <Bell size={15} /> {t('shop.live.enableSound')}
            </button>
          )}
          <button
            onClick={() => { setScanner({}); setScanError(null); }}
            className="px-3 py-2 rounded-xl text-sm font-bold bg-gray-900 hover:bg-black text-white flex items-center gap-1.5"
          >
            <ScanLine size={15} /> {t('shop.live.scanQrHeader')}
          </button>
        </div>
      </div>

      {/* Settings strip */}
      <div className="flex flex-wrap gap-2">
        <button onClick={() => toggleSetting('acceptingBookings')} className={`px-3 py-2 rounded-xl text-xs font-bold border flex items-center gap-2 ${
          accepting ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-gray-100 border-gray-300 text-gray-600'
        }`}>
          <span className={`w-8 h-4 rounded-full relative transition ${accepting ? 'bg-emerald-500' : 'bg-gray-400'}`}>
            <span className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${accepting ? 'left-4' : 'left-0.5'}`} />
          </span>
          {accepting ? t('shop.live.acceptingOn') : t('shop.live.acceptingOff')}
        </button>
        <button onClick={() => toggleSetting('autoConfirm')} className={`px-3 py-2 rounded-xl text-xs font-bold border flex items-center gap-2 ${
          autoConfirm ? 'bg-sky-50 border-sky-200 text-sky-800' : 'bg-white border-gray-200 text-gray-700'
        }`}>
          <span className={`w-8 h-4 rounded-full relative transition ${autoConfirm ? 'bg-sky-500' : 'bg-gray-300'}`}>
            <span className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${autoConfirm ? 'left-4' : 'left-0.5'}`} />
          </span>
          {t('shop.live.autoConfirm')}
        </button>
        <span className="px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-gray-200 text-gray-600 flex items-center gap-1.5">
          <Clock size={13} /> {tf('shop.live.holdMinutes', { minutes: shop.bookingSettings?.slotDurationMin || 120 })}
        </span>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: t('shop.live.statPending'), value: counts.pending, tone: 'text-amber-600' },
          { label: t('shop.live.statConfirmed'), value: counts.confirmed, tone: 'text-emerald-600' },
          { label: t('shop.live.statServing'), value: counts.arrived, tone: 'text-sky-600' },
          {
            label: date === today ? t('shop.live.statGuestsToday') : tf('shop.live.statGuestsOn', { date: fmtDate(date) }),
            value: counts.guests,
            tone: 'text-gray-900'
          }
        ].map(s => (
          <div key={s.label} className="bg-white rounded-2xl border border-gray-200 p-4">
            <p className="text-xs font-semibold text-gray-500">{s.label}</p>
            {/* num(), not money(): a head count is not an amount and must never pick up a currency symbol. */}
            <p className={`text-2xl font-black mt-1 tabular-nums ${s.tone}`}>{num(s.value)}</p>
          </div>
        ))}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={load} className="font-bold underline">{t('shop.live.retry')}</button>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* Booking list */}
        <section className="xl:col-span-2 space-y-3">
          {pendingSorted.length > 0 && (
            <div className="space-y-3 pb-3">
              <h3 className="font-black text-gray-900 flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                {tf('shop.live.pendingHeading', { count: pendingSorted.length })}
              </h3>
              {pendingSorted.map(renderCard)}
            </div>
          )}
          <div className="flex items-center justify-between">
            <h3 className="font-black text-gray-900">
              {date === today ? t('shop.live.scheduleToday') : tf('shop.live.scheduleOn', { date: fmtDate(date) })}
            </h3>
            <label className="flex items-center gap-2 text-xs font-semibold text-gray-600 cursor-pointer">
              <input type="checkbox" checked={showClosed} onChange={e => setShowClosed(e.target.checked)} className="accent-red-600" />
              {t('shop.live.showClosed')}
            </label>
          </div>

          {!loading && dayBookings.length === 0 && pendingSorted.length === 0 && (
            <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-10 text-center text-gray-500">
              <CalendarDays size={36} className="mx-auto mb-3 text-gray-300" />
              <p className="font-semibold text-gray-700">{t('shop.live.emptyTitle')}</p>
              <p className="text-sm mt-1">{t('shop.live.emptyBody')}</p>
            </div>
          )}

          {dayBookings.map(renderCard)}
        </section>

        {/* Table board */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-black text-gray-900">
              {date === today
                ? tf('shop.live.boardAt', { time: boardTime })
                : tf('shop.live.boardOn', { date: fmtDate(date) })}
            </h3>
          </div>
          <TableBoard
            shopId={shop.id}
            tables={tables}
            board={tableBoard}
            isToday={date === today}
            onOpenTill={onOpenTill}
            onError={message => showToast(message, 'error')}
          />
        </section>
      </div>

      </div>

      {toast && (
        <div role="status" className={`fixed bottom-5 right-5 left-5 sm:left-auto sm:max-w-sm z-[70] rounded-2xl shadow-2xl px-4 py-3 text-sm font-semibold flex items-start gap-2.5 ${
          toast.tone === 'new' ? 'bg-amber-500 text-white' : toast.tone === 'error' ? 'bg-rose-600 text-white' : 'bg-gray-900 text-white'
        }`}>
          {toast.tone === 'new' ? <BellRing size={18} className="shrink-0" /> : <Bell size={18} className="shrink-0" />}
          <span className="flex-1">{toast.text}</span>
          <button onClick={() => setToast(null)} aria-label={t('shop.live.close')}><X size={16} /></button>
        </div>
      )}

      {/* Blocking, ringing "incoming call" gate — the ONLY way a PENDING request leaves this
          screen is the shop explicitly choosing Xác nhận or Từ chối here. Processes the oldest
          unresolved request first; the next one (if any) takes over as soon as this resolves. */}
      {pendingSorted.length > 0 && (
        <IncomingOrderModal
          key={pendingSorted[0].id}
          booking={pendingSorted[0]}
          queueCount={pendingSorted.length}
          busy={busyId === pendingSorted[0].id}
          onAccept={() => pendingSorted[0].change_request?.status === 'pending' ? answerChange(pendingSorted[0], true) : changeStatus(pendingSorted[0], 'confirmed')}
          onReject={() => pendingSorted[0].change_request?.status === 'pending' ? answerChange(pendingSorted[0], false) : changeStatus(pendingSorted[0], 'rejected')}
        />
      )}

      {/* Camera check-in: scanning the customer's real booking QR is the only way a confirmed
          booking becomes "arrived" — see handleScanDecode. */}
      <QrScannerModal
        open={!!scanner}
        title={scanner?.expectedId ? t('shop.live.scanQrHeader') : t('shop.live.scanTitleAny')}
        subtitle={
          scanner?.expectedId
            ? tf('shop.live.scanSubOne', { id: scanner.expectedId })
            : t('shop.live.scanSubAny')
        }
        errorMessage={scanError}
        busy={scanBusy}
        onDecode={handleScanDecode}
        onClose={() => { setScanner(null); setScanError(null); setElsewhere(null); }}
      >
        {elsewhere && (
          <div className="px-4 pt-2 flex gap-2">
            <select value={elsewhere.tableId} onChange={e => setElsewhere({ ...elsewhere, tableId: e.target.value })}
              aria-label={t('shop.live.checkInElsewhere')} className="flex-1 rounded-lg border border-gray-200 px-2 min-h-[40px] text-xs">
              <option value="">{t('shop.board.pickTable')}</option>
              {(tables?.tables || [])
                .filter(tb => tb.operational_status === 'available' && tb.seats_max >= elsewhere.booking.guests)
                .map(tb => <option key={tb.id} value={tb.id}>{tb.code} · {tf('shop.board.partyGuests', { n: tb.seats_max })}</option>)}
            </select>
            <button onClick={checkInElsewhere} disabled={!elsewhere.tableId || scanBusy}
              className="rounded-lg bg-gray-900 text-white px-3 min-h-[40px] text-xs font-bold disabled:opacity-40">{t('shop.live.checkInElsewhere')}</button>
          </div>
        )}
      </QrScannerModal>
    </div>
  );
}
