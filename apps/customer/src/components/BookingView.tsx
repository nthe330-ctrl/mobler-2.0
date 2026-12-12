import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import type { ReactNode } from 'react';
import { 
  ArrowLeft, 
  Clock, 
  CalendarDays, 
  CheckCircle2, 
  X, 
  Coffee, 
  CreditCard, 
  Check, 
  ChevronRight, 
  ShoppingBag, 
  Tag, 
  Sparkles, 
  Building2,
  Sliders,
  Plus,
  Minus,
  Edit2,
  Trash2,
  Info,
  AlertCircle,
  Loader2
} from 'lucide-react';
import { ViewState, AppliedVoucherInfo } from '../App';
import { MOCK_SHOPS, MOCK_TABLES } from '@shared/data';
import { Table, MenuItem, CoffeeShop } from '@shared/types';
import { useTheme } from '@shared/context/ThemeContext';
import { useLanguage } from '@shared/context/LanguageContext';
import { LanguageControlButton } from './LanguageSelectorModal';
import CalendarPicker from './booking/CalendarPicker';
import ClockTimePicker from './booking/ClockTimePicker';
import { isWithinOpeningHours, isPastTime, formatOpenWindow } from '@shared/openingHours';
import { formatMoney } from '@shared/currency';
import InteractiveFloorPlan from './booking/InteractiveFloorPlan';
import { useAuth } from '../context/AuthContext';
import { api, http } from '../services/api';
import { RealtimeStatus } from '@shared/api/realtime';
import { subscribeRealtime } from '@shared/api/realtimeHub';
import { AvailabilityResponse, isTableFree, toIsoDate } from '@shared/booking';

interface Props {
  id: string;
  shops?: CoffeeShop[];
  initialVoucher?: AppliedVoucherInfo;
  onNavigate: (view: ViewState) => void;
}

export type DrinkSize = 'S' | 'M' | 'L';

export interface DrinkSizeOption {
  id: DrinkSize;
  name: string;
  shortLabel: string;
  volume: string;
  surcharge: number;
  description: string;
  iconScale: string;
}

/**
 * What one item actually offers, exactly as the shop set it up.
 *
 * `/api/shops/:id/menu` already sends these and already honours the shop's three toggles:
 * a group the shop switched off arrives as an empty array (see `publicMenu` in
 * backend/server/shopData.ts). This screen used to ignore all of it and render the three
 * hard-coded lists below for every drink, so turning sugar, ice or sizes off in the
 * dashboard changed nothing for the guest, and every drink was charged the hard-coded
 * size surcharge — written in dong, shown in whatever currency the shop prices in.
 *
 * `price` on a size is the item's FULL price at that size, not an extra: the menu's
 * headline price is the cheapest size, so the extra is `size.price - item.price`.
 */
export interface ShopSizeOption {
  sizeCode: string;
  name: string;
  price: number;
  volume?: string;
}

export type ShopMenuItem = MenuItem & {
  sizeOptions?: ShopSizeOption[];
  defaultSize?: string;
  sugarOptions?: string[];
  iceOptions?: string[];
};

/**
 * Kept only as the look of the size cards (cup icon sizing) and as the shape of the legacy
 * fallback. The prices here are NOT used any more — the shop's own size prices are.
 */
export const DRINK_SIZES: DrinkSizeOption[] = [
  { 
    id: 'S', 
    name: 'Size S (Nhỏ)', 
    shortLabel: 'Size S', 
    volume: '350ml', 
    surcharge: 0, 
    description: 'Ly vừa vặn tiêu chuẩn',
    iconScale: 'text-xs'
  },
  { 
    id: 'M', 
    name: 'Size M (Vừa)', 
    shortLabel: 'Size M', 
    volume: '500ml', 
    surcharge: 6000, 
    description: 'Phổ biến nhất (+6.000đ)',
    iconScale: 'text-sm'
  },
  { 
    id: 'L', 
    name: 'Size L (Lớn)', 
    shortLabel: 'Size L', 
    volume: '700ml', 
    surcharge: 12000, 
    description: 'Thỏa thích giải khát (+12.000đ)',
    iconScale: 'text-base'
  }
];

/**
 * Drink options are stored on the order in Vietnamese, so the value must stay stable.
 * This maps each stored value to its translation key for display only.
 */
export const OPTION_LABEL_KEYS: Record<string, string> = {
  'Size S (Nhỏ)': 'booking.sizeS', 'Ly vừa vặn tiêu chuẩn': 'booking.sizeSDesc',
  'Size M (Vừa)': 'booking.sizeM', 'Phổ biến nhất (+6.000đ)': 'booking.sizeMDesc',
  'Size L (Lớn)': 'booking.sizeL', 'Thỏa thích giải khát (+12.000đ)': 'booking.sizeLDesc',
  'Không đá': 'booking.iceNone', '0% đá': 'booking.iceNoneDesc',
  'Ít đá': 'booking.iceLight', '30% đá': 'booking.iceLightDesc',
  'Vừa phải': 'booking.iceHalf', '50% đá': 'booking.iceHalfDesc',
  'Chuẩn vị quán': 'booking.iceFull', '100% đá': 'booking.iceFullDesc',
  'Không đường': 'booking.sugarNone', '0% đường': 'booking.sugarNoneDesc',
  'Ít đường': 'booking.sugarLow', '30% ngọt nhẹ': 'booking.sugarLowDesc',
  'Nửa đường': 'booking.sugarHalf', '50% thanh mát': 'booking.sugarHalfDesc',
  'Bình thường': 'booking.sugarNormal', '100% chuẩn vị': 'booking.sugarNormalDesc',
  'Nhiều đường': 'booking.sugarHigh', '120% đậm ngọt': 'booking.sugarHighDesc',
  'Tất cả': 'booking.allMenu', 'Cà phê': 'booking.coffeeCategory',
  'Trà & Trái cây': 'booking.teaCategory', 'Bánh & Tráng miệng': 'booking.bakeryCategory'
};

export interface CustomCartItem {
  cartId: string;
  menuId: string;
  name: string;
  price: number;
  basePrice: number;
  image: string;
  category: string;
  quantity: number;
  /** The shop's own size code, e.g. "M" or "500ml". Free-form, because the shop names it. */
  size?: string;
  sizeLabel?: string;
  sizeSurcharge?: number;
  ice: string;
  sugar: string;
  note?: string;
}

const TIME_SLOTS = ['08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00'];
const MENU_CATEGORIES = ['Tất cả', 'Cà phê', 'Trà & Trái cây', 'Bánh & Tráng miệng'];

const ICE_OPTIONS = [
  { label: 'Không đá', desc: '0% đá' },
  { label: '30% đá', desc: 'Ít đá' },
  { label: '50% đá', desc: 'Vừa phải' },
  { label: '100% đá', desc: 'Chuẩn vị quán' }
];

const SUGAR_OPTIONS = [
  { label: 'Không đường', desc: '0% đường' },
  { label: 'Ít đường', desc: '30% ngọt nhẹ' },
  { label: 'Nửa đường', desc: '50% thanh mát' },
  { label: 'Bình thường', desc: '100% chuẩn vị' },
  { label: 'Nhiều đường', desc: '120% đậm ngọt' }
];

type PaymentMethodId = 'vietqr' | 'momo' | 'zalopay' | 'card' | 'at_store';

/**
 * The payment methods the booking screen lists, and which of them actually works.
 *
 * `available: false` is not a styling choice — it is the state of the integration. No
 * payment provider is connected to Mobler: `POST /api/bookings` stores `payment_method`
 * as a label and no charge, authorisation or settlement happens anywhere in the codebase.
 * Four of these five were previously selectable and came with convincing detail panels: a
 * real-looking bank account (one hard-coded account, shown to every shop's guests), a
 * lucide <QrCode> icon captioned "Quét mã VietQR để thanh toán tự động", and a card
 * gateway "secured with OTP". A guest who transferred money against that panel would have
 * sent it to an account nobody in this repository controls.
 *
 * They stay on the list, disabled, because they are the documented product direction. Each
 * becomes `available: true` only together with a real integration and a server-side record
 * of the payment.
 */
const PAYMENT_OPTIONS: {
  id: PaymentMethodId;
  available: boolean;
  badge: ReactNode;
  badgeClass: string;
  nameKey: string;
  nameFallback: string;
  descKey: string;
  descFallback: string;
}[] = [
  {
    id: 'at_store',
    available: true,
    badge: <Building2 size={18} />,
    badgeClass: 'bg-purple-50 border-purple-200 text-purple-700',
    nameKey: 'booking.payAtCounter',
    nameFallback: 'Thanh toán khi đến quán',
    descKey: 'booking.payAtCounterSub',
    descFallback: 'Nhân viên sẽ thu tiền khi bạn nhận bàn'
  },
  {
    id: 'vietqr',
    available: false,
    badge: 'QR',
    badgeClass: 'bg-blue-50 border-blue-200 text-blue-700',
    nameKey: 'booking.vietqrName',
    nameFallback: 'Chuyển khoản QR (VietQR / Napas 24/7)',
    descKey: 'booking.methodComingSoon',
    descFallback: 'Chưa kết nối cổng thanh toán'
  },
  {
    id: 'momo',
    available: false,
    badge: 'MoMo',
    badgeClass: 'bg-pink-50 border-pink-200 text-pink-700',
    nameKey: 'booking.momoName',
    nameFallback: 'Ví điện tử MoMo',
    descKey: 'booking.methodComingSoon',
    descFallback: 'Chưa kết nối cổng thanh toán'
  },
  {
    id: 'zalopay',
    available: false,
    badge: 'Zalo',
    badgeClass: 'bg-cyan-50 border-cyan-200 text-cyan-700',
    nameKey: 'booking.payWithZaloPay',
    nameFallback: 'Ví ZaloPay',
    descKey: 'booking.methodComingSoon',
    descFallback: 'Chưa kết nối cổng thanh toán'
  },
  {
    id: 'card',
    available: false,
    badge: <CreditCard size={18} />,
    badgeClass: 'bg-amber-50 border-amber-200 text-amber-700',
    nameKey: 'booking.cardName',
    nameFallback: 'Thẻ Visa / Master / Napas',
    descKey: 'booking.methodComingSoon',
    descFallback: 'Chưa kết nối cổng thanh toán'
  }
];

export default function BookingView({ id, shops, initialVoucher, onNavigate }: Props) {
  const { theme } = useTheme();
  const isLight = theme === 'light';
  const { language, t, translateShop, translateMenuItem } = useLanguage();
  /** Translate a stored drink-option value for display (the stored value stays Vietnamese). */
  const tOpt = (v?: string) => (v && OPTION_LABEL_KEYS[v] ? t(OPTION_LABEL_KEYS[v], v) : (v || ''));

  // Combine shops from props and MOCK_SHOPS to guarantee finding the requested shop
  const combinedShops = useMemo(() => {
    const list: CoffeeShop[] = [];
    const seenIds = new Set<string>();

    if (shops && shops.length > 0) {
      shops.forEach(s => {
        if (s && s.id && !seenIds.has(s.id)) {
          seenIds.add(s.id);
          list.push(s);
        }
      });
    }

    MOCK_SHOPS.forEach(s => {
      if (s && s.id && !seenIds.has(s.id)) {
        seenIds.add(s.id);
        list.push(s);
      }
    });

    return list;
  }, [shops]);

  const targetId = String(id || '').trim();
  const rawShop = combinedShops.find(s => 
    s.id === targetId || 
    String(s.id).trim() === targetId ||
    (s.placeId && s.placeId === targetId) ||
    (s.slug && s.slug === targetId) ||
    s.name.toLowerCase() === targetId.toLowerCase()
  );
  const shop = rawShop ? translateShop(rawShop) : undefined;
  const [selectedDate, setSelectedDate] = useState('Today');
  const [selectedTime, setSelectedTime] = useState(TIME_SLOTS[2]);
  const [selectedTable, setSelectedTable] = useState<Table | null>(null);
  const [dateTimeTab, setDateTimeTab] = useState<'both' | 'calendar' | 'clock'>('both');
  
  // Step state: 'booking' -> 'menu' -> 'confirm' -> 'payment'
  //
  // There is no 'success' step any more. One used to exist and nothing ever reached it:
  // a successful POST navigates to the bookings list (highlightBookingId), which shows the
  // REAL record the server returned. The old screen showed a locally invented code next to
  // a placeholder QR, so a guest who ever saw it would have been handed a check-in code the
  // backend has never heard of.
  const [step, setStep] = useState<'booking' | 'menu' | 'confirm' | 'payment'>('booking');
  
  // Detailed Cart with Ice & Sugar Customization
  const [cartItems, setCartItems] = useState<CustomCartItem[]>([]);
  const [menuFilter, setMenuFilter] = useState('Tất cả');
  const [bookingNote, setBookingNote] = useState('');
  const [appliedVoucher, setAppliedVoucher] = useState<{ code: string; discount: number; label: string; type?: string } | null>(
    initialVoucher
      ? { code: initialVoucher.code, discount: initialVoucher.discount, label: initialVoucher.label, type: initialVoucher.type }
      : null
  );
  const [showVoucherInput, setShowVoucherInput] = useState(false);
  const [voucherCodeInput, setVoucherCodeInput] = useState('');
  
  // Product Detail & Customization Modal State
  const [customizingItem, setCustomizingItem] = useState<ShopMenuItem | null>(null);
  const [editingCartId, setEditingCartId] = useState<string | null>(null);
  const [customSize, setCustomSize] = useState<string>('');
  const [customIce, setCustomIce] = useState<string>('100% đá');   // stored value, shown via tOpt()
  const [customSugar, setCustomSugar] = useState<string>('Bình thường');   // stored value, shown via tOpt()
  const [customQuantity, setCustomQuantity] = useState<number>(1);
  const [customItemNote, setCustomItemNote] = useState<string>('');

  /**
   * The three option groups for the item being customised, straight from the shop.
   * An empty list means the shop turned that group off, and the section is not rendered —
   * the guest is never asked a question the shop does not want asked.
   */
  const itemSizes: ShopSizeOption[] = customizingItem?.sizeOptions || [];
  const itemIceOptions: string[] = customizingItem?.iceOptions || [];
  const itemSugarOptions: string[] = customizingItem?.sugarOptions || [];

  /** Extra charged for a size, over the item's headline (cheapest-size) price. */
  const sizeSurchargeOf = (code: string): number => {
    if (!customizingItem) return 0;
    const chosen = itemSizes.find(s => s.sizeCode === code);
    return chosen ? Math.max(0, chosen.price - customizingItem.price) : 0;
  };

  // Payment states
  //
  // ONLINE_PAYMENT_METHODS are kept in the type and listed in the UI as the product
  // direction, but none of them is wired to a payment provider: the backend only records
  // whichever label the client sends. So the default — and the only selectable option — is
  // `at_store`, which is the one thing that is actually true today.
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>('at_store');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submissionStage, setSubmissionStage] = useState<number>(1);

  /**
   * The booking this screen is waiting on, and what the shop finally said about it.
   *
   * The three steps used to be a timer: stage 2 at 700 ms, stage 3 at 1.4 s, and step 3
   * reads "Quán đã xác nhận đặt bàn thành công!". Nothing had been confirmed — the booking
   * was still `pending` and the shop had not touched it. The guest was told their table was
   * secured and then sent to a list that said "waiting for the shop", which is the one
   * thing §5 forbids: success is announced only once the system says it actually happened.
   *
   * Now the screen stays until a real answer arrives, and only a real answer fills the bar.
   */
  const [waitingBookingId, setWaitingBookingId] = useState<string | null>(null);
  const [submissionOutcome, setSubmissionOutcome] = useState<
    null | 'confirmed' | 'rejected' | 'cancelled' | 'expired'
  >(null);

  // ---------------- Live availability (real-time) ----------------
  const { isAuthenticated, openAuthModal } = useAuth();
  const [availability, setAvailability] = useState<AvailabilityResponse | null>(null);
  const [availabilityError, setAvailabilityError] = useState<{ code?: string; message: string } | null>(null);
  const [liveStatus, setLiveStatus] = useState<RealtimeStatus>('connecting');
  const [submitError, setSubmitError] = useState<string | null>(null);
  // The shop's real menu for pre-ordering drinks (empty if the shop has none).
  const [shopMenu, setShopMenu] = useState<MenuItem[]>([]);
  const [liveNotice, setLiveNotice] = useState<string | null>(null);

  const resolveIsoDate = (dateKey: string) => {
    if (dateKey === 'Today') return toIsoDate(new Date());
    if (dateKey === 'Tomorrow') {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      return toIsoDate(d);
    }
    return dateKey;
  };
  const isoDate = resolveIsoDate(selectedDate);
  const shopId = rawShop?.id;

  const loadAvailability = useCallback(async () => {
    if (!shopId) return;
    try {
      const res = await api.getAvailability(shopId, isoDate);
      setAvailability(res);
      setAvailabilityError(
        res.accepting_bookings === false
          ? { code: 'SHOP_PAUSED', message: t('booking.pausedOnline', 'Quán đang tạm ngưng nhận đặt bàn trực tuyến.') }
          : null
      );
    } catch (err: any) {
      setAvailability(null);
      setAvailabilityError({ code: err?.code, message: err?.message || t('booking.tablesLoadFailed', 'Không tải được tình trạng bàn') });
    }
  }, [shopId, isoDate]);

  useEffect(() => {
    loadAvailability();
  }, [loadAvailability]);

  useEffect(() => {
    if (!shopId) return;
    let alive = true;
    api.getShopMenu(shopId).then(r => alive && setShopMenu(r.items)).catch(() => alive && setShopMenu([]));
    return () => { alive = false; };
  }, [shopId]);

  // Subscribe to live changes for this shop: other customers booking, staff locking tables...
  const loadRef = useRef(loadAvailability);
  loadRef.current = loadAvailability;
  useEffect(() => {
    if (!shopId) return;
    return subscribeRealtime({
      watchShops: [shopId],
      onStatus: setLiveStatus,
      onEvent: (event, data) => {
        if (event === 'availability' && data?.shop_id === shopId) loadRef.current();
        if (event === 'ready') loadRef.current();
      }
    });
  }, [shopId]);

  // If the table the customer picked just got taken by someone else, tell them right away.
  useEffect(() => {
    if (!availability || !selectedTable || availability.date !== isoDate) return;
    if (!isTableFree(availability, selectedTable.id, selectedTime)) {
      setLiveNotice(`Bàn T0${selectedTable.id.replace('t', '')} vừa được đặt hoặc khóa lúc ${selectedTime}. Vui lòng chọn bàn hoặc giờ khác.`);
    } else {
      setLiveNotice(null);
    }
  }, [availability, selectedTable, selectedTime, isoDate]);

  const handleCompleteBookingAndVerify = async () => {
    setSubmitError(null);
    if (!isAuthenticated) {
      openAuthModal('login', {
        reason: t('booking.signInPrompt', 'Đăng nhập hoặc tạo tài khoản khách hàng để quán nhận được yêu cầu đặt bàn của bạn.'),
        onSuccess: () => submitRef.current()
      });
      return;
    }
    if (!shop) return;

    setIsSubmitting(true);
    setSubmissionStage(1);
    setSubmissionOutcome(null);
    setWaitingBookingId(null);

    try {
      const res = await api.createBooking({
        shop_id: shop.id,
        date: isoDate,
        time: selectedTime,
        guests: selectedTable?.seats || 2,
        table_id: selectedTable?.id,
        note: bookingNote || undefined,
        order: cartItems.length > 0 ? {
          items: cartItems.map(c => ({
            name: c.name,
            quantity: c.quantity,
            price: c.price,
            options: `${c.size ? `Size ${tOpt(c.size)} • ` : ''}${tOpt(c.ice)} • ${tOpt(c.sugar)}${c.note ? ` • ${t('booking.noteTag', 'Ghi chú')}: ${c.note}` : ''}`,
            image: c.image
          })),
          subtotal: menuSubtotal,
          total: grandTotal
        } : undefined,
        voucher_applied: appliedVoucher || undefined,
        payment_method: paymentMethod,
        deposit_fee: depositFee,
        discount_amount: discountAmount,
        grand_total: grandTotal
      });
      if (res.achievements_unlocked?.length) {
        try {
          sessionStorage.setItem('mobler_new_achievements', JSON.stringify(res.achievements_unlocked));
        } catch { /* ignore */ }
      }
      /*
       * Step 1 is genuinely finished: the server has the request and gave it an id. What
       * happens next is the shop's to decide, so the screen hands over to the watcher below
       * instead of counting down. A shop with auto-confirm on answers in the same response,
       * and that is a real answer, so it finishes here.
       */
      const created = res.booking;
      if (created.status === 'confirmed') {
        setSubmissionStage(3);
        setSubmissionOutcome('confirmed');
        setTimeout(() => {
          setIsSubmitting(false);
          onNavigate({ name: 'bookings', highlightBookingId: created.id });
        }, 1200);
      } else {
        setSubmissionStage(2);
        setWaitingBookingId(created.id);
      }
    } catch (err: any) {
      setIsSubmitting(false);
      if (err?.status === 401) {
        openAuthModal('login', { reason: t('booking.sessionExpired', 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.'), onSuccess: () => submitRef.current() });
        return;
      }
      if (err?.code === 'SLOT_TAKEN' || err?.code === 'FULLY_BOOKED') {
        if (err.data?.availability) setAvailability(err.data.availability);
        setSelectedTable(null);
        setStep('booking');
      }
      /*
       * A time that has gone by is a different problem from a table someone else took, so the
       * recovery is different: the table the guest picked is still fine, it is the hour that is
       * gone. Keep their table and send them back to change the time, rather than clearing the
       * choice they made and making them pick all over again.
       */
      if (err?.code === 'SLOT_PAST' || err?.code === 'DATE_PAST') {
        if (err.data?.availability) setAvailability(err.data.availability);
        setStep('booking');
      }
      setSubmitError(err?.message || t('booking.failed', 'Đặt bàn thất bại, vui lòng thử lại'));
    }
  };
  const submitRef = useRef(handleCompleteBookingAndVerify);
  submitRef.current = handleCompleteBookingAndVerify;

  /**
   * Watch the booking the guest is waiting on, until the shop actually answers.
   *
   * Two routes on purpose, and the polling one is not belt-and-braces. Measured on 07/11
   * against the live tunnel: the SSE stream connects and then delivers nothing at all,
   * because the proxy in front of the server buffers it. A screen that only listened to the
   * stream would sit here for ever while the shop had already pressed Confirm. So the
   * stream is the fast path and the poll is the one that guarantees an answer arrives.
   */
  useEffect(() => {
    if (!waitingBookingId) return;
    let alive = true;

    const settle = (b: any) => {
      if (!alive || !b || b.id !== waitingBookingId || b.status === 'pending') return;
      if (b.status === 'confirmed') {
        setSubmissionStage(3);
        setSubmissionOutcome('confirmed');
        // Long enough to read "the shop confirmed", short enough not to feel stuck.
        setTimeout(() => {
          if (!alive) return;
          setIsSubmitting(false);
          setWaitingBookingId(null);
          onNavigate({ name: 'bookings', highlightBookingId: b.id });
        }, 1400);
      } else {
        // Rejected, cancelled or expired: the bar is finished either way — an answer came —
        // but the guest decides when to leave, so no automatic redirect.
        setSubmissionStage(3);
        setSubmissionOutcome(
          b.status === 'rejected' ? 'rejected' : b.status === 'expired' ? 'expired' : 'cancelled'
        );
      }
    };

    const stopStream = subscribeRealtime({
      http,
      onEvent: (event, data: any) => {
        if (event === 'booking' && data?.booking) settle(data.booking);
      }
    });

    const poll = async () => {
      try {
        const res = await api.getMyBookings();
        settle((res.bookings || []).find((b: any) => b.id === waitingBookingId));
      } catch {
        // Keep waiting and try again; a dropped poll is not an answer.
      }
    };
    const timer = window.setInterval(poll, 4000);
    poll();

    return () => {
      alive = false;
      stopStream();
      window.clearInterval(timer);
    };
  }, [waitingBookingId]);

  /*
   * Two effects used to live here and both have been removed:
   *
   *  1. A 10-minute countdown started the moment the guest opened the last step, under the
   *     heading "Đang giữ chỗ cho bạn". Nothing was held: the POST that creates the booking
   *     only runs when the guest presses the button at the bottom of that step, there is no
   *     `held` state on a table, and no reservation of any kind existed while the clock ran.
   *     Nothing happened when it hit 00:00 either — the number was decoration. A timer that
   *     tells a guest their table is being kept, while no record exists, is exactly the
   *     "pending state with nothing behind it" the project rules forbid.
   *
   *  2. A locally generated code (`'CF' + 4 random digits`) presented as the booking code.
   *     The real one is the server's booking id, and check-in scans `MOBLER-BOOKING:<id>`,
   *     so the invented code would have failed at the counter.
   *
   * A real hold needs a `held` row with a TTL on the server (plan item 0.2). Until that
   * exists the screen says plainly that the table is not held yet.
   */

  if (!shop) {
    return (
      <div className={`p-8 text-center ${isLight ? 'text-slate-700' : 'text-[#A48F7A]'}`}>
        <p className="text-base font-bold mb-4">{t('booking.shopNotFound', 'Không tìm thấy thông tin quán.')}</p>
        <button 
          onClick={() => onNavigate({ name: 'home' })}
          className="px-4 py-2 rounded-xl bg-[#800020] text-white font-bold text-sm"
        >
          {t('booking.backHome', t('booking.backHome', 'Về trang chủ'))}
        </button>
      </div>
    );
  }

  /* Two different questions, deliberately kept apart:
     - isTimeSelectable: is this hour bookable AT ALL on this date? Shop closed, or the
       hour already gone today. True the moment a date is picked — it must not wait for a
       table, which is what used to leave every hour open until one was chosen.
     - isTableAvailable: is this particular table still free at that hour? Needs a table. */
  const isTimeSelectable = (date: string, time: string) => {
    const iso = resolveIsoDate(date);
    if (isPastTime(iso, time)) return false;
    return isWithinOpeningHours(shop?.openingHours, iso, time);
  };

  const openWindowLabel = formatOpenWindow(shop?.openingHours, resolveIsoDate(selectedDate));

  const isTableAvailable = (tableId: string, date: string, time: string) => {
    if (!availability) return !availabilityError;
    // Availability is loaded per day; for a different day assume free until it loads.
    if (availability.date !== resolveIsoDate(date)) return true;
    return isTableFree(availability, tableId, time);
  };

  const formatDateDisplay = (dateStr: string) => {
    if (dateStr === 'Today') return t('booking.today', 'Hôm nay');
    if (dateStr === 'Tomorrow') return t('booking.tomorrow', 'Ngày mai');
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const parts = dateStr.split('-');
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return dateStr;
  };

  const totalItemCount: number = cartItems.reduce((sum, item) => sum + item.quantity, 0);
  
  const menuSubtotal: number = cartItems.reduce((sum, item) => sum + (item.price * item.quantity), 0);

  /**
   * No deposit is charged. This was `20000` — a constant invented in the browser, added to
   * `grand_total`, and written into the booking record by the backend, which trusts the
   * client's `deposit_fee` outright. Three things were wrong with it: nothing ever collects
   * the money, no shop has a deposit setting to turn it on, and the number is currency-blind
   * — a Taipei shop's guest was charged a "deposit" of NT$20,000 (~US$600) on screen.
   *
   * Booking tiers are modelled in shared/booking.ts (`free` | `deposit_light` | `prepaid`),
   * and launch runs `free` only. When `deposit_light` arrives, this reads the amount from
   * the shop's own settings, in the shop's own currency, and the server — never the client —
   * decides what is owed.
   */
  const depositFee = 0;
  const discountAmount = appliedVoucher ? appliedVoucher.discount : 0;
  const grandTotal = Math.max(0, menuSubtotal + depositFee - discountAmount);

  /**
   * Every amount on this screen belongs to THIS shop, so it is formatted in the shop's own
   * currency — not in đồng. The old one-liner appended 'đ' to everything, which meant a
   * Taipei shop's NT$180 latte was shown to the guest as "180đ" while the shop's own
   * dashboard, the menu editor and the stored record all said NT$180.
   *
   * No conversion happens here or anywhere else: the number is the number the shop entered,
   * and only the symbol and the grouping follow the reader's language.
   */
  const shopCurrency = shop?.currency_code;
  const formatCurrency = (val: number) => formatMoney(val, shopCurrency, language);

  const translatedMenu = useMemo(() => shopMenu.map(translateMenuItem), [language, shopMenu]);

  const filteredMenuItems = translatedMenu.filter(item => {
    if (menuFilter === 'Tất cả' || menuFilter === t('booking.allMenu', 'Tất cả')) return true;
    if (menuFilter === 'Cà phê' || menuFilter === t('booking.coffeeCategory', 'Cà phê')) return item.category === 'Cà phê' || item.category === 'Coffee' || item.category === '咖啡' || item.category === 'กาแฟ';
    if (menuFilter === 'Trà & Trái cây' || menuFilter === t('booking.teaCategory', 'Trà & Trái cây')) return item.category === 'Trà & Trái cây' || item.category === 'Tea & Fruits' || item.category === '茶與水果茶' || item.category === 'ชาและผลไม้';
    if (menuFilter === 'Bánh & Tráng miệng' || menuFilter === t('booking.bakeryCategory', 'Bánh & Tráng miệng')) return item.category === 'Bánh & Tráng miệng' || item.category === 'Pastry & Dessert' || item.category === '烘焙甜點' || item.category === 'เบเกอรี่และของหวาน';
    return true;
  });

  const isBogoActive = appliedVoucher?.code === 'MORNINGCOFFEE' || appliedVoucher?.type === 'BOGO';

  const [voucherError, setVoucherError] = useState<string | null>(null);

  /**
   * Vouchers this guest is actually entitled to at this shop.
   *
   * The screen used to say "tap Enter code to apply your offer" and stop there, which only
   * helps somebody who already knows a code. A shop could aim a voucher at a tier and
   * nobody in that tier would ever learn it existed. The server decides who sees what — it
   * is the only side that knows how many completed visits this guest has here.
   */
  const [suggestedVouchers, setSuggestedVouchers] = useState<any[]>([]);
  const orderValue = menuSubtotal + depositFee;
  useEffect(() => {
    if (!shop?.id || !isAuthenticated) {
      setSuggestedVouchers([]);
      return;
    }
    let alive = true;
    api
      .getMyVouchersAtShop(shop.id, orderValue)
      .then(res => alive && setSuggestedVouchers(res.vouchers || []))
      // A suggestion that cannot be fetched is simply not shown; the guest can still type a
      // code, exactly as before. Never fail a booking over a nice-to-have.
      .catch(() => alive && setSuggestedVouchers([]));
    return () => {
      alive = false;
    };
  }, [shop?.id, isAuthenticated, orderValue]);

  const applySuggestedVoucher = async (v: any) => {
    setVoucherError(null);
    try {
      // Goes through the same server check as a typed code, so the amount shown is the one
      // the server agreed to — never one the app worked out for itself.
      const res = await api.validateVoucher(v.code, shop?.id, orderValue);
      setAppliedVoucher({
        code: res.voucher.code,
        discount: res.calculatedDiscount,
        label: `${res.voucher.title} -${formatMoney(res.calculatedDiscount, shop?.currency_code, language)}`,
        type: 'DISCOUNT'
      });
      setShowVoucherInput(false);
    } catch (err: any) {
      setVoucherError(err?.message || t('booking.invalidCode', 'Mã không hợp lệ'));
    }
  };

  const handleApplyVoucher = async () => {
    const code = voucherCodeInput.trim().toUpperCase();
    if (!code) return;
    setVoucherError(null);
    try {
      // Checked by the server: shop vouchers, Mobler promos and your own reward vouchers.
      const res = await api.validateVoucher(code, shop?.id, menuSubtotal + depositFee);
      setAppliedVoucher({ code: res.voucher.code, discount: res.calculatedDiscount, label: `${res.voucher.title} -${formatMoney(res.calculatedDiscount, shop?.currency_code, language)}`, type: 'DISCOUNT' });
      setShowVoucherInput(false);
      setVoucherCodeInput('');
    } catch (err: any) {
      setVoucherError(err?.message || t('booking.invalidCode', 'Mã không hợp lệ'));
    }
  };

  // Open item customization modal (New or Edit)
  const openItemModal = (item: ShopMenuItem, existingCartItem?: CustomCartItem) => {
    setCustomizingItem(item);
    // Defaults come from what this item offers, not from constants: a shop whose sizes are
    // "250ml / 400ml" has no "M", and pre-selecting one would price the order off a size
    // that does not exist.
    const sizes = item.sizeOptions || [];
    const firstSize = item.defaultSize && sizes.some(s => s.sizeCode === item.defaultSize)
      ? item.defaultSize
      : sizes[0]?.sizeCode || '';
    if (existingCartItem) {
      setEditingCartId(existingCartItem.cartId);
      setCustomSize(sizes.some(s => s.sizeCode === existingCartItem.size) ? existingCartItem.size! : firstSize);
      setCustomIce(existingCartItem.ice);
      setCustomSugar(existingCartItem.sugar);
      setCustomQuantity(existingCartItem.quantity);
      setCustomItemNote(existingCartItem.note || '');
    } else {
      setEditingCartId(null);
      setCustomSize(firstSize);
      setCustomIce((item.iceOptions || [])[0] || t('booking.iceFullDesc', '100% đá'));
      setCustomSugar((item.sugarOptions || [])[0] || t('booking.sugarNormal', 'Bình thường'));
      // If BOGO promo is active and item is eligible, default 1 converts to 2 (Buy 1 Get 1)
      const isEligibleForBogo = isBogoActive && (item.isBogoEligible || item.category === 'Cà phê');
      setCustomQuantity(isEligibleForBogo ? 2 : 1);
      setCustomItemNote(isEligibleForBogo ? t('booking.bogoApplyBtn', 'Áp dụng Mua 1 Tặng 1 (Nhận 2 ly)') : '');
    }
  };

  // Save customized item to cart
  const handleSaveCustomItem = () => {
    if (!customizingItem) return;

    const isBakery = customizingItem.category.includes('Bánh');
    // No size list means the shop sells this at one price — there is nothing to add.
    const chosenSize = itemSizes.find(s => s.sizeCode === customSize);
    const finalSize: string | undefined = isBakery || !chosenSize ? undefined : chosenSize.sizeCode;
    const sizeSurcharge = chosenSize ? sizeSurchargeOf(chosenSize.sizeCode) : 0;
    const finalUnitPrice = customizingItem.price + sizeSurcharge;
    const finalSizeLabel = chosenSize ? chosenSize.name : undefined;
    const finalIce = isBakery ? t('booking.iceNone', 'Không đá') : customIce;
    const finalSugar = isBakery ? t('booking.sugarNormal', 'Bình thường') : customSugar;

    if (editingCartId) {
      // Update existing item
      setCartItems(prev => prev.map(item => {
        if (item.cartId === editingCartId) {
          return {
            ...item,
            size: finalSize,
            sizeLabel: finalSizeLabel,
            sizeSurcharge: sizeSurcharge,
            basePrice: customizingItem.price,
            price: finalUnitPrice,
            quantity: customQuantity,
            ice: finalIce,
            sugar: finalSugar,
            note: customItemNote.trim()
          };
        }
        return item;
      }));
    } else {
      // Add new item (or merge if same options exist)
      const sizeKey = finalSize || 'NONE';
      const cartKey = `${customizingItem.id}_${sizeKey}_${finalIce}_${finalSugar}_${customItemNote.trim()}`;
      
      setCartItems(prev => {
        const existingIdx = prev.findIndex(item => item.cartId === cartKey);
        if (existingIdx >= 0) {
          const next = [...prev];
          next[existingIdx].quantity += customQuantity;
          return next;
        } else {
          return [
            ...prev,
            {
              cartId: cartKey,
              menuId: customizingItem.id,
              name: customizingItem.name,
              basePrice: customizingItem.price,
              price: finalUnitPrice,
              size: finalSize,
              sizeLabel: finalSizeLabel,
              sizeSurcharge: sizeSurcharge,
              image: customizingItem.image,
              category: customizingItem.category,
              quantity: customQuantity,
              ice: finalIce,
              sugar: finalSugar,
              note: customItemNote.trim()
            }
          ];
        }
      });
    }

    setCustomizingItem(null);
  };

  const handleRemoveCartItem = (cartId: string) => {
    setCartItems(prev => prev.filter(item => item.cartId !== cartId));
  };

  const getItemCountInCart = (menuId: string) => {
    return cartItems.filter(item => item.menuId === menuId).reduce((sum, i) => sum + i.quantity, 0);
  };

  return (
    <div className={`flex flex-col min-h-full pb-28 transition-colors duration-300 ${isLight ? 'bg-transparent' : 'bg-[#120E0C]'}`}>
      {/* Top Header */}
      <div className={`border-b px-4 py-3.5 sticky top-0 z-30 shadow-sm transition-all ${
        isLight 
          ? 'bg-white/95 backdrop-blur-md border-red-200 text-[#1E1B18]' 
          : 'bg-[#120E0C]/95 backdrop-blur-md border-[#3E3023] text-[#EBE3DB]'
      }`}>
        <div className="w-full max-w-4xl mx-auto flex items-center justify-between">
          <button 
            onClick={() => {
              if (step === 'menu') setStep('booking');
              else if (step === 'confirm') {
                if (totalItemCount > 0) setStep('menu');
                else setStep('booking');
              }
              else if (step === 'payment') setStep('confirm');
              else onNavigate({ name: 'store', id });
            }} 
            className={`w-9 h-9 flex items-center justify-center rounded-full border transition-colors ${
              isLight ? 'bg-slate-100 border-red-200 text-[#800020] hover:bg-red-50' : 'bg-[#1A1510] border-[#4A3B2C] text-white hover:bg-[#251E18]'
            }`}
          >
            <ArrowLeft size={18} />
          </button>

          <div className="text-center">
            <h1 className="text-sm md:text-base font-bold truncate max-w-[200px] md:max-w-md">
              {/* The step number is already part of every booking.stepN translation
                  ("1. Choose Zone & Table", "1. Chọn vị trí & bàn", …), so prefixing one here
                  printed it twice in every language. The fallbacks carry the number instead,
                  for the case where a key is missing. */}
              {step === 'booking' && t('booking.step1', '1. Chọn bàn & Giờ')}
              {step === 'menu' && t('booking.step2', '2. Chọn món trước')}
              {step === 'confirm' && t('booking.step3', '3. Xác nhận đặt bàn')}
              {step === 'payment' && t('booking.step4', '4. Xác nhận & Thanh toán')}
            </h1>
            <p className={`text-[10px] md:text-xs truncate max-w-[200px] md:max-w-md ${isLight ? 'text-red-900 font-semibold' : 'text-[#D4AF37]'}`}>
              {shop.name}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
              isLight ? 'bg-red-100 text-[#800020]' : 'bg-[#251E18] text-[#D4AF37]'
            }`}>
              {step === 'booking' && '1/4'}
              {step === 'menu' && '2/4'}
              {step === 'confirm' && '3/4'}
              {step === 'payment' && '4/4'}
            </span>
            <LanguageControlButton variant="badge" />
          </div>
        </div>
      </div>

      {/* Main Container */}
      <div className="p-4 md:p-6 flex-1 w-full max-w-4xl mx-auto">
        {/* Auto-applied Voucher Banner notice if applied */}
        {appliedVoucher && (
          <div className="mb-4 p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 flex items-center justify-between shadow-xs">
            <div className="flex items-center gap-2">
              <Sparkles size={16} className="text-emerald-600 shrink-0" />
              <div className="text-left">
                <span className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                  {t('booking.voucherActive', 'Đang kích hoạt ưu đãi')}: {appliedVoucher.code} (-{formatCurrency(appliedVoucher.discount)})
                </span>
                <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                  {t('booking.autoDiscount', t('booking.autoDiscount', 'Khuyến mãi tự động khấu trừ trực tiếp khi thanh toán'))}
                </p>
              </div>
            </div>
            <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-emerald-600 text-white uppercase tracking-wider shrink-0">
              {t('booking.applied', t('booking.applied', 'Đã áp dụng'))}
            </span>
          </div>
        )}
        
        {/* ================= LIVE STATUS & ERRORS ================= */}
        <div className="space-y-2 mb-4">
          {availabilityError ? (
            <div role="alert" className="flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs bg-amber-50 text-amber-900 border-amber-300">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span>
                {availabilityError.code === 'SHOP_NOT_PARTNER'
                  ? t('booking.notPartner', 'Quán này chưa dùng Mobler Shop nên chưa nhận đặt bàn trực tuyến. Bạn vẫn có thể xem thông tin và gọi điện cho quán.')
                  : availabilityError.message}
              </span>
            </div>
          ) : (
            <div className={`flex items-center justify-between rounded-xl border px-3 py-2 text-[11px] font-semibold ${
              isLight ? 'bg-white border-slate-200 text-slate-600' : 'bg-[#18130F] border-[#3E3023] text-[#A48F7A]'
            }`}>
              <span className="flex items-center gap-2">
                <span className={`inline-block w-2 h-2 rounded-full ${liveStatus === 'live' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'}`} />
                {liveStatus === 'live' ? t('booking.liveTables', 'Tình trạng bàn cập nhật trực tiếp') : t('booking.connectingLive', 'Đang kết nối cập nhật trực tiếp…')}
              </span>
              {availability && (
                <span>{t('booking.freeTablesAt', '{free}/{total} bàn trống lúc {time}')
                  .replace('{free}', String(availability.tables.filter(tb => isTableFree(availability, tb.id, selectedTime)).length))
                  .replace('{total}', String(availability.tables.length))
                  .replace('{time}', selectedTime)}</span>
              )}
            </div>
          )}
          {liveNotice && step !== 'booking' && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs bg-rose-50 text-rose-700 border-rose-300">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span>{liveNotice}</span>
            </div>
          )}
          {submitError && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs bg-rose-50 text-rose-700 border-rose-300">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span className="flex-1">{submitError}</span>
              <button type="button" onClick={() => setSubmitError(null)} aria-label={t('common.close', 'Đóng')}><X size={14} /></button>
            </div>
          )}
        </div>

        {/* ================= STEP 1: BOOKING ================= */}
        {step === 'booking' && (
          <div className="animate-in fade-in slide-in-from-right-3 space-y-5">
            {/* View Switcher Tabs: Calendar / Clock / Both */}
            <div className={`p-1.5 rounded-2xl border flex items-center gap-1 text-xs font-bold transition-all overflow-hidden ${
              isLight 
                ? 'bg-red-50/80 border-red-200 shadow-sm' 
                : 'bg-[#18130F] border-[#3E3023]'
            }`}>
              <button
                type="button"
                onClick={() => setDateTimeTab('both')}
                className={`flex-1 min-w-0 py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5 ${
                  dateTimeTab === 'both'
                    ? isLight 
                      ? 'bg-white text-[#800020] shadow-sm font-extrabold' 
                      : 'bg-gradient-to-r from-[#8B6E4E] to-[#5C452E] text-white shadow-sm'
                    : isLight ? 'text-slate-600 hover:text-slate-900' : 'text-[#A48F7A] hover:text-[#EBE3DB]'
                }`}
              >
                <span className="shrink-0">⚡</span>
                <span className="truncate min-w-0">{t('booking.dateTimeTabs', 'Lịch & Giờ hẹn')}</span>
              </button>

              <button
                type="button"
                onClick={() => setDateTimeTab('calendar')}
                className={`flex-1 min-w-0 py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5 ${
                  dateTimeTab === 'calendar'
                    ? isLight 
                      ? 'bg-white text-[#800020] shadow-sm font-extrabold' 
                      : 'bg-gradient-to-r from-[#8B6E4E] to-[#5C452E] text-white shadow-sm'
                    : isLight ? 'text-slate-600 hover:text-slate-900' : 'text-[#A48F7A] hover:text-[#EBE3DB]'
                }`}
              >
                <CalendarDays size={14} className={`shrink-0 ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`} />
                <span className="truncate min-w-0">
                  <span className="hidden sm:inline">{t('booking.calendarTab', 'Lịch ngày')}: </span>
                  {formatDateDisplay(selectedDate)}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setDateTimeTab('clock')}
                className={`flex-1 min-w-0 py-2 px-3 rounded-xl transition-all flex items-center justify-center gap-1.5 ${
                  dateTimeTab === 'clock'
                    ? isLight 
                      ? 'bg-white text-[#800020] shadow-sm font-extrabold' 
                      : 'bg-gradient-to-r from-[#8B6E4E] to-[#5C452E] text-white shadow-sm'
                    : isLight ? 'text-slate-600 hover:text-slate-900' : 'text-[#A48F7A] hover:text-[#EBE3DB]'
                }`}
              >
                <Clock size={14} className={`shrink-0 ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`} />
                <span className="truncate min-w-0">
                  <span className="hidden sm:inline">{t('booking.clockTab', 'Đồng hồ')}: </span>
                  {selectedTime}
                </span>
              </button>
            </div>

            {/* Date & Time Components */}
            <div className={`grid gap-4 ${dateTimeTab === 'both' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
              {(dateTimeTab === 'both' || dateTimeTab === 'calendar') && (
                <div className="w-full">
                  <CalendarPicker
                    selectedDate={selectedDate}
                    onSelectDate={(dateKey) => {
                      setSelectedDate(dateKey);
                      if (selectedTable && !isTableAvailable(selectedTable.id, dateKey, selectedTime)) {
                        setSelectedTable(null);
                      }
                    }}
                    isLight={isLight}
                  />
                </div>
              )}

              {(dateTimeTab === 'both' || dateTimeTab === 'clock') && (
                <div className="w-full">
                  <ClockTimePicker
                    selectedTime={selectedTime}
                    onSelectTime={(time) => setSelectedTime(time)}
                    isTableAvailable={(time) =>
                      isTimeSelectable(selectedDate, time) &&
                      (selectedTable ? isTableAvailable(selectedTable.id, selectedDate, time) : true)
                    }
                    openWindowLabel={openWindowLabel}
                    isLight={isLight}
                  />
                </div>
              )}
            </div>

            {/* Interactive Floor Plan with Tables and Chairs */}
            <div>
              <InteractiveFloorPlan
                tables={MOCK_TABLES}
                selectedTable={selectedTable}
                onSelectTable={(table) => setSelectedTable(table)}
                selectedDate={formatDateDisplay(selectedDate)}
                selectedTime={selectedTime}
                isTableAvailable={isTableAvailable}
                isLight={isLight}
              />
            </div>

            {/* Selected Table Detail Card */}
            {selectedTable && (() => {
              const isAvailable = isTableAvailable(selectedTable.id, selectedDate, selectedTime);
              return (
                <div className={`rounded-2xl p-4 border relative overflow-hidden animate-in slide-in-from-bottom-3 ${
                  !isAvailable
                    ? 'bg-rose-50/70 dark:bg-rose-950/30 border-2 border-rose-500 shadow-md'
                    : isLight 
                      ? 'bg-white border-2 border-red-600 shadow-md' 
                      : 'bg-gradient-to-b from-[#201A16] to-[#14100D] border-[#D4AF37]'
                }`}>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className={`font-bold text-sm flex items-center gap-2 ${
                      !isAvailable
                        ? 'text-rose-600 dark:text-rose-400'
                        : isLight ? 'text-[#800020]' : 'text-[#D4AF37]'
                    }`}>
                      {!isAvailable ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
                      {t('booking.tableSelectedPrefix', 'Bàn đã chọn')} (T0{selectedTable.id.replace('t', '')})
                    </h3>
                    <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full ${
                      !isAvailable
                        ? 'bg-rose-200 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200 border border-rose-300 dark:border-rose-700'
                        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                    }`}>
                      {!isAvailable ? t('booking.occupiedThisHour', 'Đã kín giờ này') : t('booking.tableFree', 'Bàn trống')}
                    </span>
                  </div>
                  <div className="flex gap-3">
                    <img src={selectedTable.photo} alt="Table view" className="w-20 h-20 rounded-xl object-cover border border-red-200" />
                    <div className="flex-1">
                      <p className={`font-bold text-xs mb-1.5 ${isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'}`}>
                        {selectedTable.seats} {t('booking.seats', 'Chỗ ngồi')} • {selectedTable.type === 'sofa' ? t('booking.sofaComfort', 'Khu vực Sofa êm ái') : t('booking.seatsStandard', 'Bàn tiêu chuẩn')}
                      </p>
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-red-50 text-red-900 border border-red-200">
                          {t('booking.quietCorner', 'Góc yên tĩnh')}
                        </span>
                        <span className="text-[9px] font-bold px-2 py-0.5 rounded bg-red-50 text-red-900 border border-red-200">
                          {t('booking.nearPowerOutlet', 'Gần ổ cắm điện')}
                        </span>
                      </div>
                      <div className={`px-2.5 py-1 inline-flex text-xs font-bold rounded-lg ${
                        !isAvailable
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300 dark:border-rose-800'
                          : isLight ? 'bg-red-100 text-[#800020]' : 'bg-[#1A1510] text-[#D4AF37] border border-[#3E3023]'
                      }`}>
                        {formatDateDisplay(selectedDate)} lúc {selectedTime}
                      </div>
                    </div>
                  </div>
                  {!isAvailable && (
                    <div className="mt-3 p-2.5 rounded-xl bg-white/80 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/60 flex items-center gap-2 text-rose-700 dark:text-rose-300 text-xs">
                      <AlertCircle size={14} className="shrink-0 text-rose-500" />
                      <span>{t('booking.slotTaken', 'Bàn bạn đang chọn đã kín vào lúc {time}. Vui lòng đổi giờ hoặc chọn bàn khác.').replace('{time}', selectedTime)}</span>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {/* ================= STEP 2: MENU (CHỌN MÓN TRƯỚC VỚI TÙY BIẾN ĐÁ/ĐƯỜNG) ================= */}
        {step === 'menu' && (
          <div className="animate-in fade-in slide-in-from-right-3 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className={`text-base font-bold ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>
                  {t('booking.preorderMenu', 'Thực đơn chọn trước')}
                </h2>
                <p className="text-xs text-slate-500">{t('booking.preorderMenuDesc', 'Nhấn vào món để xem mô tả và tùy chỉnh mức đá & đường')}</p>
              </div>
              {totalItemCount > 0 && (
                <span className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                  isLight ? 'bg-red-100 text-[#800020]' : 'bg-[#D4AF37]/20 text-[#D4AF37] border border-[#D4AF37]/40'
                }`}>
                  {t('booking.itemsSelectedCount', `Đã chọn ${totalItemCount} món`).replace('{count}', totalItemCount.toString())}
                </span>
              )}
            </div>

            {/* Category Filter Chips */}
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
              {MENU_CATEGORIES.map(cat => {
                const catLabel = cat === 'Tất cả' ? t('booking.catAll', 'Tất cả')
                  : cat === 'Cà phê' ? t('booking.catCoffee', 'Cà phê')
                  : cat === 'Trà & Trái cây' ? t('booking.catTea', 'Trà & Trái cây')
                  : cat === 'Bánh & Tráng miệng' ? t('booking.catBakery', 'Bánh & Tráng miệng')
                  : cat;
                return (
                  <button
                    key={tOpt(cat)}
                    onClick={() => setMenuFilter(cat)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all border ${
                      menuFilter === cat 
                        ? isLight ? 'bg-[#800020] text-white border-[#800020]' : 'bg-[#D4AF37] text-black border-[#D4AF37]' 
                        : isLight ? 'bg-white text-slate-700 border-red-200 hover:border-red-400' : 'bg-[#1A1510] text-[#A48F7A] border-[#3E3023]'
                    }`}
                  >
                    {catLabel}
                  </button>
                );
              })}
            </div>

            {/* Special BOGO promotion info banner in Menu step */}
            {isBogoActive && (
              <div className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-500/15 via-red-500/10 to-amber-500/15 border-2 border-amber-500/40 flex items-start gap-3 shadow-xs">
                <div className="w-8 h-8 rounded-xl bg-amber-500 text-black font-extrabold text-xs flex items-center justify-center shrink-0 shadow-sm">
                  1+1
                </div>
                <div>
                  <h4 className="text-xs font-bold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                    <Sparkles size={14} className="text-amber-500" />
                    Đang kích hoạt Mua 1 Tặng 1: {appliedVoucher?.code}
                  </h4>
                  <p className="text-[11px] text-amber-800/80 dark:text-amber-400/90 mt-0.5 leading-relaxed">
                    {t('booking.bogoPick', t('booking.bogoPick', 'Chọn các món gắn nhãn'))} <strong className="text-red-700 dark:text-amber-300 font-bold bg-amber-200/60 dark:bg-black/40 px-1 rounded">{t('booking.bogoTag', 'Mua 1 Tặng 1')}</strong> {t('booking.bogoAuto', 'sẽ tự động nhận')} <strong>2 ly</strong> {t('booking.bogoPick2', t('booking.bogoPick2', 'và được tặng 100% giá trị ly thứ 2 khi thanh toán!'))}
                  </p>
                </div>
              </div>
            )}

            {/* Selected Items summary strip if any */}
            {cartItems.length > 0 && (
              <div className={`p-3 rounded-2xl border space-y-2 ${
                isLight ? 'bg-amber-50/70 border-amber-200' : 'bg-[#1E1712] border-[#4A3B2C]'
              }`}>
                <div className="flex justify-between items-center">
                  <span className={`text-xs font-bold flex items-center gap-1.5 ${
                    isLight ? 'text-amber-900' : 'text-[#D4AF37]'
                  }`}>
                    <ShoppingBag size={14} /> Món đang chọn trong giỏ ({totalItemCount}):
                  </span>
                  <button 
                    onClick={() => setCartItems([])}
                    className="text-[11px] text-slate-400 hover:text-red-500 font-semibold"
                  >
                    {t('booking.clearAll', t('booking.clearAll', 'Xóa tất cả'))}
                  </button>
                </div>
                <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                  {cartItems.map(cItem => (
                    <div 
                      key={cItem.cartId}
                      onClick={() => {
                        const original = shopMenu.find(m => m.id === cItem.menuId);
                        if (original) openItemModal(original, cItem);
                      }}
                      className={`px-2.5 py-1.5 rounded-xl border flex items-center gap-2 shrink-0 cursor-pointer shadow-sm ${
                        isLight ? 'bg-white border-amber-300' : 'bg-[#251E18] border-[#3E3023]'
                      }`}
                    >
                      <span className="w-5 h-5 rounded-full bg-red-100 text-[#800020] text-[10px] font-bold flex items-center justify-center">
                        {cItem.quantity}
                      </span>
                      <div className="text-left">
                        <p className={`text-xs font-bold truncate max-w-[120px] ${isLight ? 'text-slate-800' : 'text-slate-200'}`}>
                          {cItem.name}
                        </p>
                        <p className="text-[9px] text-slate-500">
                          {cItem.sizeLabel ? `Size ${cItem.size || 'M'} • ` : ''}{cItem.ice} • {cItem.sugar}
                        </p>
                      </div>
                      <Edit2 size={12} className="text-slate-400 ml-1" />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Menu Items List */}
            <div className="space-y-3">
              {shopMenu.length === 0 && (
                <p className={`col-span-full text-center text-sm py-8 ${isLight ? 'text-slate-500' : 'text-[#A48F7A]'}`}>
                  {t('booking.menuEmptyNotice', t('booking.menuEmptyNotice', 'Quán chưa cập nhật thực đơn. Bạn có thể bỏ qua bước gọi món trước và chọn món tại quán.'))}
                </p>
              )}
              {filteredMenuItems.map(item => {
                const count = getItemCountInCart(item.id);
                const isBakery = item.category.includes('Bánh');
                const isBogoItem = isBogoActive && (item.isBogoEligible || item.category === 'Cà phê');

                return (
                  <div 
                    key={item.id} 
                    onClick={() => openItemModal(item)}
                    className={`border rounded-2xl p-3.5 flex gap-3.5 transition-all cursor-pointer group relative overflow-hidden ${
                      isLight 
                        ? count > 0 
                          ? 'bg-white border-2 border-red-600 shadow-md ring-2 ring-red-100' 
                          : 'bg-white border-red-200 hover:border-red-400 shadow-sm' 
                        : count > 0 
                          ? 'bg-[#1E1813] border border-[#D4AF37] shadow-md' 
                          : 'bg-gradient-to-b from-[#201A16] to-[#14100D] border-[#4A3B2C] hover:border-[#6B533E]'
                    }`}
                  >
                    {isBogoItem && (
                      <div className="absolute top-0 right-0 bg-gradient-to-l from-amber-500 to-red-600 text-white text-[9px] font-extrabold px-2.5 py-0.5 rounded-bl-xl shadow-xs flex items-center gap-1 z-10 uppercase tracking-wider">
                        <Sparkles size={10} /> {t('booking.bogoBadge', 'Mua 1 Tặng 1 (Nhận 2)')}
                      </div>
                    )}

                    <div className="relative w-24 h-24 shrink-0">
                      <img 
                        src={item.image} 
                        alt={item.name} 
                        className="w-full h-full rounded-2xl object-cover border border-red-100" 
                      />
                      {count > 0 && (
                        <span className="absolute -top-1.5 -left-1.5 w-6 h-6 rounded-full bg-[#800020] text-white text-xs font-bold flex items-center justify-center shadow-md border-2 border-white">
                          {count}
                        </span>
                      )}
                    </div>

                    <div className="flex-1 flex flex-col justify-between">
                      <div>
                        <div className="flex items-start justify-between gap-1">
                          <h3 className={`font-bold text-sm ${isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'} group-hover:text-[#800020] transition-colors`}>
                            {item.name}
                          </h3>
                        </div>
                        <p className="text-[11px] text-slate-500 line-clamp-2 mt-1 leading-relaxed">
                          {item.description}
                        </p>
                      </div>

                      {/* Customization tags preview */}
                      {!isBakery && (
                        <div className="flex items-center flex-wrap gap-1.5 text-[9px] text-slate-400 mt-1">
                          {isBogoItem && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 font-bold border border-amber-300">
                              🎁 {t('booking.bogoShort', 'Mua 1 = Nhận 2')}
                            </span>
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#251E18] text-slate-700 dark:text-slate-300 font-semibold border border-slate-200 dark:border-[#3E3023]">
                            🥤 Size S / M / L
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#251E18] border border-slate-200 dark:border-[#3E3023]">
                            🧊 {t('booking.iceTag', 'Tùy chọn đá')}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#251E18] border border-slate-200 dark:border-[#3E3023]">
                            🍯 {t('booking.sugarTag', 'Mức đường')}
                          </span>
                        </div>
                      )}

                      <div className="flex justify-between items-center mt-2 pt-1 border-t border-slate-100 dark:border-[#251E18]">
                        <p className={`font-bold text-sm ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>
                          {formatCurrency(item.price)}
                        </p>
                        
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            openItemModal(item);
                          }}
                          className={`text-xs font-bold px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5 ${
                            isLight 
                              ? count > 0 
                                ? 'bg-red-50 text-[#800020] border border-red-300' 
                                : 'bg-[#800020] text-white shadow-sm hover:bg-[#6B0D1B]' 
                              : count > 0 
                                ? 'bg-[#251E18] text-[#D4AF37] border border-[#D4AF37]' 
                                : 'bg-[#D4AF37] text-black font-bold'
                          }`}
                        >
                          <Sliders size={13} />
                          <span>{count > 0 ? `${t('booking.customizeBtn', 'Tùy chọn')} (${count})` : t('booking.selectItemBtn', 'Chọn món')}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ================= STEP 3: CONFIRM ================= */}
        {step === 'confirm' && (
          <div className="animate-in fade-in slide-in-from-right-3 space-y-4">
            <h2 className={`text-base font-bold ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>
              {t('booking.checkBookingDetails', 'Kiểm tra thông tin đặt bàn')}
            </h2>

            {/* Store & Table details card */}
            <div className={`rounded-2xl p-4 border ${
              isLight ? 'bg-white border-red-300 shadow-sm' : 'bg-gradient-to-b from-[#201A16] to-[#14100D] border-[#4A3B2C]'
            }`}>
              <div className="flex justify-between items-start mb-3 pb-3 border-b border-dashed border-red-200 dark:border-[#3E3023]">
                <div>
                  <h3 className={`font-bold text-sm ${isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'}`}>{shop.name}</h3>
                  <p className="text-xs text-slate-500 truncate max-w-[220px]">{shop.address}</p>
                </div>
                <button 
                  onClick={() => setStep('booking')} 
                  className={`text-xs font-bold underline ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}
                >
                  {t('booking.changeBtn', 'Thay đổi')}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <p className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">{t('booking.tableLocation', 'Vị trí bàn')}</p>
                  <p className={`font-bold text-sm ${isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'}`}>
                    {selectedTable ? `${t('booking.table', 'Bàn')} T0${selectedTable.id.replace('t', '')} (${selectedTable.seats} ${t('booking.seats', 'chỗ')})` : t('booking.tableDefault', 'Bàn tự chọn')}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">{t('booking.arrivalTime', 'Thời gian đến')}</p>
                  <p className={`font-bold text-sm ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>
                    {selectedTime} • {formatDateDisplay(selectedDate)}
                  </p>
                </div>
              </div>
            </div>

            {/* Ordered Menu Review with Ice & Sugar Breakdown */}
            <div className={`rounded-2xl p-4 border ${
              isLight ? 'bg-white border-red-300 shadow-sm' : 'bg-gradient-to-b from-[#201A16] to-[#14100D] border-[#4A3B2C]'
            }`}>
              <div className="flex justify-between items-center mb-3">
                <div className="flex items-center gap-2">
                  <Coffee size={16} className={isLight ? 'text-[#800020]' : 'text-[#D4AF37]'} />
                  <h3 className={`font-bold text-xs uppercase tracking-wider ${isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'}`}>
                    {t('booking.selectedItemsReview', 'Món đã chọn')} ({totalItemCount})
                  </h3>
                </div>
                <button 
                  onClick={() => setStep('menu')} 
                  className={`text-xs font-bold underline ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}
                >
                  {totalItemCount > 0 ? t('booking.addOrEditItems', 'Thêm / Sửa món') : `+ ${t('booking.selectItemBtn', 'Chọn món')}`}
                </button>
              </div>

              {cartItems.length > 0 ? (
                <div className="space-y-3 mb-2">
                  {cartItems.map((item) => {
                    const isBakery = item.category.includes('Bánh');
                    return (
                      <div key={item.cartId} className="flex justify-between items-start text-xs py-2 border-b border-slate-100 dark:border-[#251E18] last:border-none">
                        <div className="flex gap-2.5">
                          <span className="font-bold px-2 py-0.5 rounded-lg bg-red-100 text-[#800020] text-xs h-fit shrink-0">
                            {item.quantity}x
                          </span>
                          <div>
                            <p className={`font-bold text-xs ${isLight ? 'text-slate-800' : 'text-[#EBE3DB]'}`}>
                              {item.name}
                            </p>
                            {!isBakery && (
                              <div className="flex flex-wrap gap-1.5 mt-1">
                                {item.size && (
                                  <span className="text-[10px] px-2 py-0.5 rounded bg-red-50 text-[#800020] dark:bg-[#302114] dark:text-[#D4AF37] font-bold border border-red-200 dark:border-[#523820]">
                                    🥤 {item.sizeLabel || `Size ${item.size}`}
                                  </span>
                                )}
                                <span className="text-[10px] px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold border border-blue-200">
                                  🧊 {item.ice}
                                </span>
                                <span className="text-[10px] px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold border border-amber-200">
                                  🍯 {item.sugar}
                                </span>
                              </div>
                            )}
                            {item.note && (
                              <p className="text-[10px] text-slate-500 italic mt-1">
                                ✎ {t('booking.noteTag', 'Ghi chú')}: {item.note}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="text-right flex flex-col items-end gap-1">
                          <span className={`font-bold ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>
                            {formatCurrency(item.price * item.quantity)}
                          </span>
                          <div className="flex gap-2">
                            <button 
                              onClick={() => {
                                const orig = shopMenu.find(m => m.id === item.menuId);
                                if (orig) openItemModal(orig, item);
                              }}
                              className="text-[10px] text-slate-400 hover:text-slate-700 underline"
                            >
                              {t('booking.edit', t('booking.edit', 'Sửa'))}
                            </button>
                            <button 
                              onClick={() => handleRemoveCartItem(item.cartId)}
                              className="text-[10px] text-red-400 hover:text-red-600"
                            >
                              {t('booking.remove', t('booking.remove', 'Xóa'))}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-400 italic py-1">
                  {t('booking.noPreOrder', t('booking.noPreOrder', 'Chưa chọn món trước (Bạn có thể gọi trực tiếp tại quầy khi đến quán).'))}
                </p>
              )}
            </div>

            {/* Voucher & Promotion */}
            <div className={`rounded-2xl p-4 border ${
              isLight ? 'bg-white border-red-300 shadow-sm' : 'bg-gradient-to-b from-[#201A16] to-[#14100D] border-[#4A3B2C]'
            }`}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <Tag size={16} className={isLight ? 'text-[#800020]' : 'text-[#D4AF37]'} />
                  <span className={`text-xs font-bold ${isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'}`}>{t('booking.voucherSection', 'Mã giảm giá / Voucher')}</span>
                </div>
                <button 
                  onClick={() => setShowVoucherInput(!showVoucherInput)} 
                  className={`text-xs font-bold ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}
                >
                  {showVoucherInput ? t('common.close', 'Đóng') : t('booking.applyCode', 'Nhập mã')}
                </button>
              </div>

              {appliedVoucher ? (
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700">
                  <div className="flex items-center gap-2">
                    <Sparkles size={16} className="text-emerald-600" />
                    <div>
                      <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300">{appliedVoucher.code}</p>
                      <p className="text-[10px] text-emerald-600 dark:text-emerald-400">{appliedVoucher.label}</p>
                    </div>
                  </div>
                  <button 
                    onClick={() => setAppliedVoucher(null)} 
                    className="text-xs text-slate-400 hover:text-red-600 px-1"
                  >
                    ✕
                  </button>
                </div>
              ) : showVoucherInput ? (
                <div className="flex gap-2 mt-2">
                  <input 
                    type="text" 
                    placeholder={t('booking.voucherPlaceholder', 'Nhập mã (VIP50, MORNINGCOFFEE...)')} 
                    value={voucherCodeInput}
                    onChange={(e) => setVoucherCodeInput(e.target.value)}
                    className={`flex-1 px-3 py-2 text-xs rounded-xl border uppercase font-bold focus:outline-none ${
                      isLight ? 'bg-slate-50 border-red-300 focus:border-red-600' : 'bg-[#120E0C] border-[#3E3023] text-white'
                    }`}
                  />
                  <button 
                    onClick={handleApplyVoucher}
                    className="px-3.5 py-2 rounded-xl bg-[#800020] text-white text-xs font-bold"
                  >
                    {t('booking.apply', t('booking.apply', 'Áp dụng'))}
                  </button>
                </div>
              ) : suggestedVouchers.length > 0 ? (
                /*
                 * What this guest can actually use here, offered rather than waited for.
                 * The list already arrives filtered by the server to this guest's standing
                 * at this shop, so there is nothing to check again on the way to the screen.
                 */
                <div className="space-y-1.5 mt-1">
                  <p className="text-[11px] text-slate-500">
                    {t('booking.voucherForYou', 'Ưu đãi bạn đang có ở quán này')}
                  </p>
                  {suggestedVouchers.map((v: any) => (
                    <button
                      key={v.id || v.code}
                      type="button"
                      onClick={() => applySuggestedVoucher(v)}
                      disabled={!v.meets_min_order}
                      className={`w-full flex items-center justify-between gap-2 p-2.5 rounded-xl border text-left transition ${
                        v.meets_min_order
                          ? isLight
                            ? 'bg-amber-50 border-amber-300 hover:border-amber-500'
                            : 'bg-[#1A1510] border-[#4A3B2C] hover:border-[#D4AF37]'
                          : 'opacity-60 cursor-not-allowed border-slate-200 dark:border-[#3E3023]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className={`text-xs font-bold truncate ${isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'}`}>
                          {v.title || v.code}
                        </p>
                        <p className="text-[10px] text-slate-500 truncate">
                          {v.code}
                          {/* Says why it cannot be used yet, instead of a dead button. */}
                          {!v.meets_min_order && v.min_order
                            ? ` • ${t('booking.voucherMinOrder', 'Đơn tối thiểu')} ${formatCurrency(v.min_order)}`
                            : ''}
                        </p>
                      </div>
                      {v.meets_min_order && v.calculated_discount > 0 && (
                        <span className="shrink-0 text-xs font-black text-emerald-600">
                          −{formatCurrency(v.calculated_discount)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">{t('booking.voucherHint', 'Chạm "Nhập mã" để áp dụng ưu đãi của bạn (kể cả voucher thưởng thành tựu)')}</p>
              )}
              {voucherError && <p role="alert" className="text-[11px] text-rose-600 mt-1.5">{voucherError}</p>}
            </div>

            {/* Note input for shop */}
            <div>
              <h3 className={`font-bold text-xs mb-1.5 ${isLight ? 'text-slate-800' : 'text-[#EBE3DB]'}`}>
                {t('booking.noteLabel', t('booking.noteLabel', 'Ghi chú cho quán khi đến nhận bàn (Tùy chọn)'))}
              </h3>
              <textarea 
                value={bookingNote}
                onChange={(e) => setBookingNote(e.target.value)}
                placeholder={t('booking.notePlaceholder', 'Ví dụ: Giữ bàn cạnh cửa sổ, có mang theo laptop làm việc...')}
                className={`w-full border rounded-xl p-3 text-xs focus:outline-none ${
                  isLight ? 'bg-white border-red-300 text-slate-800 focus:border-red-600' : 'bg-[#1A1510] border-[#3E3023] text-[#EBE3DB]'
                }`}
                rows={2}
              />
            </div>

            {/* Price breakdown */}
            <div className={`rounded-2xl p-4 border space-y-2 text-xs ${
              isLight ? 'bg-white border-red-300 shadow-sm' : 'bg-gradient-to-b from-[#201A16] to-[#14100D] border-[#4A3B2C]'
            }`}>
              <div className="flex justify-between text-slate-500">
                <span>{t('booking.itemsTotal', 'Tiền món')} ({totalItemCount} {t('booking.itemsUnit', 'món')})</span>
                <span>{formatCurrency(menuSubtotal)}</span>
              </div>
              {/* Only shown when a deposit actually applies, which no shop can switch on yet. */}
              {depositFee > 0 && (
                <div className="flex justify-between text-slate-500">
                  <span>{t('booking.depositFee', 'Phí đặt cọc giữ bàn')}</span>
                  <span>{formatCurrency(depositFee)}</span>
                </div>
              )}
              {discountAmount > 0 && (
                <div className="flex justify-between text-emerald-600 font-bold">
                  <span className="flex items-center gap-1">
                    <Sparkles size={13} />
                    {isBogoActive ? `${t('promotions.bogoBadge', 'Mua 1 Tặng 1')} (${appliedVoucher?.code})` : `${t('booking.discountAmount', 'Ưu đãi giảm giá')} (${appliedVoucher?.code})`}
                  </span>
                  <span>-{formatCurrency(discountAmount)}</span>
                </div>
              )}
              <div className={`flex justify-between items-center pt-2 border-t font-bold text-sm ${
                isLight ? 'border-red-100 text-[#1E1B18]' : 'border-[#3E3023] text-[#EBE3DB]'
              }`}>
                <span>{t('booking.grandTotal', 'Tổng thanh toán')}</span>
                <span className={`text-base font-bold ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>
                  {formatCurrency(grandTotal)}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* ================= STEP 4: PAYMENT ================= */}
        {step === 'payment' && (
          <div className="animate-in fade-in slide-in-from-right-3 space-y-4">
            {/*
              Replaces the old "Đang giữ chỗ cho bạn" + 10:00 countdown. The table is not
              held at this point and the clock was counting nothing down — see the comment
              on the removed effects above.
            */}
            <div className="p-3 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-300 dark:border-sky-800 flex items-start gap-2">
              <Info size={18} className="text-sky-700 dark:text-sky-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-xs font-bold text-sky-900 dark:text-sky-200">{t('booking.notHeldTitle', 'Bàn chưa được giữ')}</p>
                <p className="text-[10px] leading-relaxed text-sky-800 dark:text-sky-300">
                  {t('booking.notHeldDesc', 'Bàn chỉ được giữ sau khi bạn gửi yêu cầu và quán xác nhận. Bước này chưa thu bất kỳ khoản nào.')}
                </p>
              </div>
            </div>

            {/* Total Amount Card */}
            <div className={`p-4 rounded-2xl border ${
              isLight ? 'bg-white border-red-300 shadow-sm' : 'bg-gradient-to-b from-[#201A16] to-[#14100D] border-[#4A3B2C]'
            }`}>
              <div className="text-center pb-3 border-b border-dashed border-red-100 dark:border-[#3E3023]">
                <p className="text-[10px] uppercase font-bold text-slate-400 tracking-widest mb-1">{t('booking.totalAmount', 'Số tiền thanh toán')}</p>
                <p className={`text-2xl font-bold ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>
                  {formatCurrency(grandTotal)}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {selectedTable ? `${t('booking.table', 'Bàn')} T0${selectedTable.id.replace('t', '')}` : t('booking.table', 'Bàn')} • {shop.name}
                </p>
              </div>

              <div className="pt-2.5 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-500">
                  <span>
                    {t('booking.itemsTotal', 'Tiền món')} ({totalItemCount})
                    {depositFee > 0 ? ` + ${t('booking.depositFee', 'Cọc bàn')}` : ''}:
                  </span>
                  <span>{formatCurrency(menuSubtotal + depositFee)}</span>
                </div>
                {discountAmount > 0 && appliedVoucher && (
                  <div className="flex justify-between text-emerald-600 font-bold items-center">
                    <span className="flex items-center gap-1">
                      <Sparkles size={13} /> {t('promotions.discountBadge', 'Khuyến mãi')} ({appliedVoucher.code}):
                    </span>
                    <span>-{formatCurrency(discountAmount)}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Payment Method Selector */}
            <div>
              <h3 className={`font-bold text-xs uppercase tracking-wider mb-2.5 ${isLight ? 'text-slate-800' : 'text-[#EBE3DB]'}`}>
                {t('booking.choosePaymentMethod', 'Chọn phương thức thanh toán')}
              </h3>

              {/*
                One list built from data, instead of five near-identical labels. Only
                `at_store` is selectable: the other four stay listed because they are the
                product direction, and stay disabled because no payment provider is wired up
                — the backend simply records whichever label the client sends and no money
                moves anywhere. Presenting them as working options, with a bank account and
                a QR placeholder behind them, is what this screen used to do.
              */}
              <div className="space-y-2">
                {PAYMENT_OPTIONS.map(opt => {
                  const isSelected = paymentMethod === opt.id;
                  const disabled = !opt.available;
                  return (
                    <label
                      key={opt.id}
                      className={`flex items-center justify-between p-3.5 rounded-2xl border transition-all ${
                        disabled
                          ? `cursor-not-allowed opacity-60 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#15110E] border-[#3E3023]'}`
                          : isSelected
                            ? `cursor-pointer ${isLight ? 'bg-red-50/70 border-red-600 shadow-sm' : 'bg-[#251E18] border-[#D4AF37]'}`
                            : `cursor-pointer ${isLight ? 'bg-white border-slate-200' : 'bg-[#15110E] border-[#3E3023]'}`
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <input
                          type="radio"
                          name="paymentMethod"
                          checked={isSelected}
                          disabled={disabled}
                          onChange={() => { if (!disabled) setPaymentMethod(opt.id); }}
                          className="accent-[#800020]"
                        />
                        <div className={`w-9 h-9 shrink-0 rounded-xl border flex items-center justify-center font-bold text-xs ${opt.badgeClass}`}>
                          {opt.badge}
                        </div>
                        <div className="min-w-0">
                          <p className={`text-xs font-bold ${isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'}`}>{t(opt.nameKey, opt.nameFallback)}</p>
                          <p className="text-[10px] text-slate-500">{t(opt.descKey, opt.descFallback)}</p>
                        </div>
                      </div>
                      <span className={`text-[9px] font-bold px-2 py-0.5 rounded shrink-0 ml-2 ${
                        opt.available ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                      }`}>
                        {opt.available
                          ? t('common.recommended', 'Khuyên dùng')
                          : t('booking.methodUnavailable', 'Chưa khả dụng')}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* The one method that works is the only one with a detail block. */}
            <div className={`p-4 rounded-2xl border text-center space-y-2 ${
              isLight ? 'bg-white border-red-300 shadow-sm' : 'bg-gradient-to-b from-[#201A16] to-[#14100D] border-[#4A3B2C]'
            }`}>
              <Building2 className="mx-auto text-purple-600" size={36} />
              {/* Not the same wording as the option row above it, which already says
                  "Thanh toán trực tiếp tại quầy" — repeating it read like a glitch. */}
              <h4 className="font-bold text-sm">{t('booking.whenYouArrive', 'Khi bạn đến quán')}</h4>
              <p className="text-xs text-slate-500">
                {t('booking.payAtShopDesc', 'Bạn có thể thanh toán bằng tiền mặt hoặc thẻ khi đến quán và check-in nhận bàn.')}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* ================= PRODUCT DETAIL & ICE/SUGAR CUSTOMIZATION MODAL ================= */}
      {customizingItem && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div className={`w-full max-w-lg rounded-t-3xl sm:rounded-3xl border max-h-[90vh] flex flex-col overflow-hidden shadow-2xl transition-all animate-in slide-in-from-bottom-6 ${
            isLight ? 'bg-white border-red-200 text-[#1E1B18]' : 'bg-[#1A1510] border-[#4A3B2C] text-[#EBE3DB]'
          }`}>
            {/* Modal Header */}
            <div className={`p-4 border-b flex items-center justify-between shrink-0 ${
              isLight ? 'border-red-100 bg-red-50/50' : 'border-[#3E3023] bg-[#201A16]'
            }`}>
              <div className="flex items-center gap-2">
                <Coffee size={18} className={isLight ? 'text-[#800020]' : 'text-[#D4AF37]'} />
                <h3 className="font-bold text-sm">
                  {editingCartId ? t('booking.editItem', 'Chỉnh sửa món') : t('booking.customizeItem', 'Tùy chỉnh món nước')}
                </h3>
              </div>
              <button 
                onClick={() => setCustomizingItem(null)}
                className={`w-8 h-8 rounded-full flex items-center justify-center border transition-all ${
                  isLight ? 'bg-white border-slate-200 text-slate-500 hover:text-black' : 'bg-[#251E18] border-[#4A3B2C] text-slate-400 hover:text-white'
                }`}
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="p-4 overflow-y-auto space-y-5">
              {/* Item Info Banner */}
              <div className="flex gap-3.5">
                <img 
                  src={customizingItem.image} 
                  alt={customizingItem.name} 
                  className="w-24 h-24 rounded-2xl object-cover border border-red-100 shrink-0 shadow-sm"
                />
                <div className="flex-1 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        isLight ? 'bg-red-100 text-[#800020]' : 'bg-[#251E18] text-[#D4AF37]'
                      }`}>
                        {customizingItem.category}
                      </span>
                    </div>
                    <h4 className="font-bold text-base">{customizingItem.name}</h4>
                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                      {customizingItem.description}
                    </p>
                  </div>
                  <p className={`font-bold text-base mt-2 ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>
                    {formatCurrency(customizingItem.price + sizeSurchargeOf(customSize))}
                    {sizeSurchargeOf(customSize) > 0 && (
                      <span className="text-[11px] font-normal text-slate-400 ml-1.5">
                        ({t('booking.basePrice', 'gốc')} {formatCurrency(customizingItem.price)} + {formatCurrency(sizeSurchargeOf(customSize))})
                      </span>
                    )}
                  </p>
                </div>
              </div>

              {/* Option 1: DRINK SIZE — only when the shop offers more than one size. */}
              {itemSizes.length > 1 && (
                <div className={`p-4 rounded-2xl border space-y-3 ${
                  isLight ? 'bg-slate-50/80 border-slate-200' : 'bg-[#15110E] border-[#3E3023]'
                }`}>
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">🥤</span>
                      <div>
                        <h5 className="font-bold text-xs uppercase tracking-wider">{t('booking.sizeTitle', 'Kích cỡ ly (Size)')}</h5>
                        <p className="text-[10px] text-slate-500">{t('booking.sizeDesc', 'Chọn dung tích ly to hoặc nhỏ theo nhu cầu')}</p>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-red-100 text-[#800020] dark:bg-[#3E2510] dark:text-[#D4AF37]">
                      {t('booking.required', t('booking.required', 'Bắt buộc'))}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {itemSizes.map((sizeOpt, sizeIdx) => {
                      const isSelected = customSize === sizeOpt.sizeCode;
                      const extra = sizeSurchargeOf(sizeOpt.sizeCode);
                      return (
                        <button
                          key={sizeOpt.sizeCode}
                          type="button"
                          onClick={() => setCustomSize(sizeOpt.sizeCode)}
                          className={`p-3 rounded-2xl border text-center flex flex-col items-center justify-between transition-all relative ${
                            isSelected
                              ? isLight 
                                ? 'bg-red-50/90 border-2 border-[#800020] text-[#800020] shadow-sm' 
                                : 'bg-[#2A1E14] border-2 border-[#D4AF37] text-white shadow-sm'
                              : isLight
                                ? 'bg-white border-slate-200 text-slate-700 hover:border-red-300'
                                : 'bg-[#201A16] border-[#3E3023] text-[#A48F7A] hover:border-slate-500'
                          }`}
                        >
                          {isSelected && (
                            <div className={`absolute top-1.5 right-1.5 w-4 h-4 rounded-full flex items-center justify-center ${
                              isLight ? 'bg-[#800020] text-white' : 'bg-[#D4AF37] text-black'
                            }`}>
                              <Check size={10} strokeWidth={3} />
                            </div>
                          )}

                          {/* Visual Cup Indicator */}
                          <div className="my-1 flex items-center justify-center h-8">
                            {/* Cup grows with position in the shop's own list, which is
                                ordered cheapest first — the old code keyed this off the
                                hard-coded S/M/L ids, which a shop's sizes need not match. */}
                            <span className={`font-bold ${
                              sizeIdx === 0 ? 'text-lg' : sizeIdx === 1 ? 'text-2xl' : 'text-3xl'
                            }`}>
                              🥤
                            </span>
                          </div>

                          <p className="text-xs font-bold">{sizeOpt.name}</p>
                          {sizeOpt.volume && <p className="text-[10px] opacity-70 font-medium">{sizeOpt.volume}</p>}

                          <div className="mt-1.5 pt-1.5 border-t border-slate-100 dark:border-[#3E3023] w-full">
                            <span className={`text-[10px] font-bold ${
                              extra === 0
                                ? 'text-slate-400'
                                : isLight ? 'text-[#800020]' : 'text-[#D4AF37]'
                            }`}>
                              {`+${formatCurrency(extra)}`}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Option 2: ICE LEVEL — only when the shop offers a choice. */}
              {itemIceOptions.length > 0 && (
                <div className={`p-4 rounded-2xl border space-y-3 ${
                  isLight ? 'bg-slate-50/80 border-slate-200' : 'bg-[#15110E] border-[#3E3023]'
                }`}>
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">🧊</span>
                      <div>
                        <h5 className="font-bold text-xs uppercase tracking-wider">{t('booking.iceTitle', 'Mức đá (Ice Level)')}</h5>
                        <p className="text-[10px] text-slate-500">{t('booking.iceDesc', 'Chọn lượng đá theo khẩu vị')}</p>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-100 text-blue-800">
                      {t('booking.required', t('booking.required', 'Bắt buộc'))}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {/* The shop's own list. A label it also seeded keeps the sub-line and the
                        translation; one the shop typed itself is shown as typed. */}
                    {itemIceOptions.map((label) => {
                      const opt = ICE_OPTIONS.find(o => o.label === label) || { label, desc: '' };
                      const isSelected = customIce === opt.label;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => setCustomIce(opt.label)}
                          className={`p-2.5 rounded-xl border text-left flex items-center justify-between transition-all ${
                            isSelected
                              ? isLight 
                                ? 'bg-blue-50 border-2 border-blue-600 text-blue-900 shadow-sm' 
                                : 'bg-[#1E2530] border-2 border-[#5C89C7] text-white shadow-sm'
                              : isLight
                                ? 'bg-white border-slate-200 text-slate-700 hover:border-blue-300'
                                : 'bg-[#201A16] border-[#3E3023] text-[#A48F7A] hover:border-slate-500'
                          }`}
                        >
                          <div>
                            <p className="text-xs font-bold">{tOpt(opt.label)}</p>
                            {opt.desc && <p className="text-[10px] opacity-70">{tOpt(opt.desc)}</p>}
                          </div>
                          <div className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                            isSelected
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'border-slate-300'
                          }`}>
                            {isSelected && <Check size={10} strokeWidth={3} />}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Option 3: SUGAR LEVEL — only when the shop offers a choice. */}
              {itemSugarOptions.length > 0 && (
                <div className={`p-4 rounded-2xl border space-y-3 ${
                  isLight ? 'bg-slate-50/80 border-slate-200' : 'bg-[#15110E] border-[#3E3023]'
                }`}>
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-1.5">
                      <span className="text-base">🍯</span>
                      <div>
                        <h5 className="font-bold text-xs uppercase tracking-wider">{t('booking.sugarTitle', 'Mức đường (Độ ngọt)')}</h5>
                        <p className="text-[10px] text-slate-500">{t('booking.sugarDesc', 'Độ ngọt yêu thích của bạn')}</p>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-100 text-amber-900">
                      {t('booking.required', t('booking.required', 'Bắt buộc'))}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {itemSugarOptions.map((label) => {
                      const opt = SUGAR_OPTIONS.find(o => o.label === label) || { label, desc: '' };
                      const isSelected = customSugar === opt.label;
                      return (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => setCustomSugar(opt.label)}
                          className={`w-full p-2.5 rounded-xl border text-left flex items-center justify-between transition-all ${
                            isSelected
                              ? isLight 
                                ? 'bg-amber-50/90 border-2 border-amber-600 text-amber-900 shadow-sm' 
                                : 'bg-[#2A2318] border-2 border-[#D4AF37] text-white shadow-sm'
                              : isLight
                                ? 'bg-white border-slate-200 text-slate-700 hover:border-amber-300'
                                : 'bg-[#201A16] border-[#3E3023] text-[#A48F7A] hover:border-slate-500'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                              isSelected 
                                ? isLight ? 'bg-amber-600 border-amber-600 text-white' : 'bg-[#D4AF37] border-[#D4AF37] text-black' 
                                : 'border-slate-300'
                            }`}>
                              {isSelected && <Check size={10} strokeWidth={3} />}
                            </div>
                            <span className="text-xs font-bold">{tOpt(opt.label)}</span>
                          </div>
                          <span className="text-[11px] opacity-75 font-medium">{tOpt(opt.desc)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Special Note per item */}
              <div>
                <label className="block text-xs font-bold mb-1.5">
                  {t('booking.itemNoteLabel', t('booking.itemNoteLabel', 'Ghi chú cho món này (Tùy chọn)'))}
                </label>
                <input 
                  type="text" 
                  value={customItemNote}
                  onChange={(e) => setCustomItemNote(e.target.value)}
                  placeholder={t('booking.itemNotePlaceholder', 'Ví dụ: Mang thêm ly đá riêng, ít sữa đặc, để riêng ống hút...')}
                  className={`w-full px-3 py-2.5 text-xs rounded-xl border focus:outline-none ${
                    isLight 
                      ? 'bg-white border-slate-300 focus:border-red-600' 
                      : 'bg-[#15110E] border-[#3E3023] text-white focus:border-[#D4AF37]'
                  }`}
                />
              </div>

              {/* BOGO Active Notice inside modal if eligible */}
              {isBogoActive && (customizingItem.isBogoEligible || customizingItem.category === 'Cà phê') && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles size={16} className="text-amber-600 shrink-0" />
                    <div>
                      <p className="text-xs font-bold text-amber-900 dark:text-amber-300">
                        {t('booking.bogoApplied', t('booking.bogoApplied', 'Ưu đãi Mua 1 Tặng 1 đã áp dụng!'))}
                      </p>
                      <p className="text-[10px] text-amber-700 dark:text-amber-400">
                        {t('booking.bogoQtyNote', t('booking.bogoQtyNote', 'Số lượng đã tự động được đặt thành 2 ly (Miễn phí ly thứ 2).'))}
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500 text-black uppercase">
                    {t('booking.bogoTiny', '1 + 1 Tặng')}
                  </span>
                </div>
              )}

              {/* Quantity selector */}
              <div className={`p-3.5 rounded-2xl border flex items-center justify-between ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#15110E] border-[#3E3023]'
              }`}>
                <div>
                  <span className="text-xs font-bold block">{t('booking.quantityTitle', 'Số lượng món')}</span>
                  {isBogoActive && (customizingItem.isBogoEligible || customizingItem.category === 'Cà phê') && (
                    <span className="text-[10px] text-emerald-600 font-semibold">
                      {t('booking.bogoDouble', t('booking.bogoDouble', 'Tự động nhân đôi theo ưu đãi 1+1'))}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <button 
                    type="button"
                    onClick={() => setCustomQuantity(prev => (prev > 1 ? prev - 1 : 1))}
                    disabled={customQuantity <= 1}
                    className={`w-8 h-8 rounded-full border flex items-center justify-center transition-all ${
                      customQuantity <= 1 
                        ? 'opacity-40 cursor-not-allowed border-slate-200' 
                        : isLight ? 'bg-white border-slate-300 hover:bg-slate-100 text-slate-800' : 'bg-[#251E18] border-[#3E3023] text-white hover:bg-[#322820]'
                    }`}
                  >
                    <Minus size={14} />
                  </button>

                  <span className="text-sm font-bold w-6 text-center">{customQuantity}</span>

                  <button 
                    type="button"
                    onClick={() => setCustomQuantity(prev => prev + 1)}
                    className={`w-8 h-8 rounded-full border flex items-center justify-center transition-all ${
                      isLight ? 'bg-[#800020] text-white border-[#800020]' : 'bg-[#D4AF37] text-black border-[#D4AF37]'
                    }`}
                  >
                    <Plus size={14} />
                  </button>
                </div>
              </div>
            </div>

            {/* Modal Bottom Confirm Button */}
            <div className={`p-4 border-t shrink-0 ${
              isLight ? 'border-red-100 bg-white' : 'border-[#3E3023] bg-[#1A1510]'
            }`}>
              <button 
                type="button"
                onClick={handleSaveCustomItem}
                className={`w-full py-3.5 rounded-xl font-bold text-sm text-white shadow-md flex items-center justify-center gap-2 transition-all ${
                  isLight ? 'bg-gradient-to-r from-[#800020] to-[#6B0D1B]' : 'bg-gradient-to-r from-[#B88645] to-[#8B6E4E]'
                }`}
              >
                <span>
                  {editingCartId ? t('booking.updateItem', 'Cập nhật món') : t('booking.addToOrder', 'Thêm vào đơn hàng')} • {formatCurrency((customizingItem.price + sizeSurchargeOf(customSize)) * customQuantity)}
                </span>
                <CheckCircle2 size={16} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= STICKY BOTTOM ACTION BARS ================= */}
      
      {/* 1. Bar for Step: BOOKING */}
      {/*
        The bar renders even with no table chosen yet.
        It used to be gated on `selectedTable`, so a guest who had not realised they were
        meant to tap the floor plan saw no footer at all — no button, no hint, nothing
        saying what the next step was. An empty screen cannot explain itself, so the bar
        now always shows, with the continue buttons greyed out and a line saying what is
        missing. Same treatment the "table is already full" case has always had.
      */}
      {step === 'booking' && (() => {
        const isCurrentTableAvailable = selectedTable
          ? isTableAvailable(selectedTable.id, selectedDate, selectedTime)
          : false;
        const canContinue = !!selectedTable && isCurrentTableAvailable;
        return (
          <div className={`fixed bottom-0 left-0 right-0 w-full z-40 border-t shadow-2xl transition-all pb-[env(safe-area-inset-bottom,0px)] ${
            isLight ? 'bg-white/95 backdrop-blur-xl border-red-300' : 'bg-[#120E0C]/95 backdrop-blur-xl border-[#4A3B2C]'
          }`}>
            <div className="w-full max-w-4xl mx-auto p-4 md:px-6 md:py-3.5">
              <div className="flex justify-between items-center mb-2.5 px-1">
                <div>
                  <p className="text-[10px] uppercase font-bold text-slate-400 tracking-widest">{t('booking.selected', 'Bàn đã chọn')}</p>
                  <p className={`font-bold text-sm md:text-base flex items-center gap-2 ${
                    !canContinue
                      ? 'text-rose-600 dark:text-rose-400'
                      : isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'
                  }`}>
                    <span>
                      {selectedTable
                        ? `T0${selectedTable.id.replace('t', '')} • ${selectedTime}`
                        : `${t('booking.noTableYet', 'Chưa chọn bàn')} • ${selectedTime}`}
                    </span>
                    {selectedTable && !isCurrentTableAvailable && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                        {t('booking.full', t('booking.full', 'Đã kín'))}
                      </span>
                    )}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] uppercase font-bold text-slate-400 tracking-widest">{t('booking.selectDate', 'Ngày đến')}</p>
                  <p className={`font-bold text-xs md:text-sm ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>
                    {formatDateDisplay(selectedDate)}
                  </p>
                </div>
              </div>

              {/* Nothing picked yet — say so, and say where to pick. */}
              {!selectedTable && (
                <div className="mb-3 px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 flex items-center gap-2 text-rose-700 dark:text-rose-300 text-xs animate-in fade-in">
                  <AlertCircle size={14} className="shrink-0 text-rose-500" />
                  <span className="text-[11px] md:text-xs">
                    {t('booking.pickTableFirst', 'Bạn chưa chọn bàn. Chạm vào một bàn còn trống trên sơ đồ phía trên để tiếp tục.')}
                  </span>
                </div>
              )}

              {/* Notice when selected table is booked for this time */}
              {selectedTable && !isCurrentTableAvailable && (
                <div className="mb-3 px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 flex items-center gap-2 text-rose-700 dark:text-rose-300 text-xs animate-in fade-in">
                  <AlertCircle size={14} className="shrink-0 text-rose-500" />
                  <span className="text-[11px] md:text-xs">
                    {t('booking.slotTaken', 'Bàn bạn đang chọn đã kín vào lúc {time}. Vui lòng đổi giờ hoặc chọn bàn khác.').replace('{time}', selectedTime)}
                  </span>
                </div>
              )}
              
              <div className="flex gap-3">
                <button
                  disabled={!canContinue}
                  onClick={() => {
                    if (canContinue) setStep('confirm');
                  }}
                  className={`flex-1 py-3 md:py-3.5 rounded-xl font-bold text-xs md:text-sm border transition-all ${
                    !canContinue
                      ? 'bg-slate-100 dark:bg-[#181411] border-slate-200 dark:border-[#2D241C] text-slate-400 dark:text-stone-600 cursor-not-allowed opacity-70'
                      : isLight ? 'bg-white border-red-600 text-[#800020] hover:bg-red-50' : 'bg-[#1A1510] border-[#D4AF37] text-[#D4AF37]'
                  }`}
                >
                  {t('booking.skipDrinks', 'Bỏ qua món')}
                </button>
                <button
                  disabled={!canContinue}
                  onClick={() => {
                    if (canContinue) setStep('menu');
                  }}
                  className={`flex-[2] py-3 md:py-3.5 rounded-xl font-bold text-xs md:text-sm flex items-center justify-center gap-2 transition-all ${
                    !canContinue
                      ? 'bg-slate-200 dark:bg-[#251E18] text-slate-400 dark:text-stone-500 border border-slate-300 dark:border-[#3E3023] cursor-not-allowed opacity-75 shadow-none'
                      : isLight ? 'bg-gradient-to-r from-[#800020] to-[#6B0D1B] text-white shadow-md' : 'bg-gradient-to-r from-[#B88645] to-[#8B6E4E] text-white shadow-md'
                  }`}
                >
                  <Coffee size={15} />
                  <span>
                    {!selectedTable
                      ? t('booking.pickTableFirstBtn', 'Hãy chọn bàn trước')
                      : !isCurrentTableAvailable
                        ? `Bàn đã kín (${selectedTime})`
                        : t('booking.preorderDrinksBtn', 'Chọn trước món')}
                  </span>
                  {canContinue && <ChevronRight size={14} />}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 2. Bar for Step: MENU */}
      {step === 'menu' && (
        <div className={`fixed bottom-0 left-0 right-0 w-full z-40 border-t shadow-2xl transition-all pb-[env(safe-area-inset-bottom,0px)] ${
          isLight ? 'bg-white/95 backdrop-blur-xl border-red-300' : 'bg-[#120E0C]/95 backdrop-blur-xl border-[#4A3B2C]'
        }`}>
          <div className="w-full max-w-4xl mx-auto p-4 md:px-6 md:py-3.5">
            <div className="flex justify-between items-center mb-3 px-1">
              <div className="flex items-center gap-2">
                <ShoppingBag size={18} className={isLight ? 'text-[#800020]' : 'text-[#D4AF37]'} />
                <div>
                  <p className="text-[10px] uppercase font-bold text-slate-400 tracking-widest">{t('booking.selected', 'Đã chọn')}</p>
                  <p className={`font-bold text-xs md:text-sm ${isLight ? 'text-[#1E1B18]' : 'text-[#EBE3DB]'}`}>
                    {totalItemCount > 0 ? `${totalItemCount} món` : t('booking.noItemsSelected', 'Chưa chọn món')}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-[10px] uppercase font-bold text-slate-400 tracking-widest">{t('booking.itemsTotal', 'Tạm tính')}</p>
                <p className={`font-bold text-sm md:text-base ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>
                  {formatCurrency(menuSubtotal)}
                </p>
              </div>
            </div>

            <button 
              onClick={() => setStep('confirm')}
              className={`w-full py-3.5 md:py-4 rounded-xl font-bold text-sm text-white shadow-md flex items-center justify-center gap-2 transition-all ${
                isLight ? 'bg-gradient-to-r from-[#800020] to-[#6B0D1B]' : 'bg-gradient-to-r from-[#B88645] to-[#8B6E4E]'
              }`}
            >
              <span>{t('booking.continueReview', 'Tiếp tục (Xem lại & Xác nhận)')}</span>
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* 3. Bar for Step: CONFIRM */}
      {step === 'confirm' && (
        <div className={`fixed bottom-0 left-0 right-0 w-full z-40 border-t shadow-2xl transition-all pb-[env(safe-area-inset-bottom,0px)] ${
          isLight ? 'bg-white/95 backdrop-blur-xl border-red-300' : 'bg-[#120E0C]/95 backdrop-blur-xl border-[#4A3B2C]'
        }`}>
          <div className="w-full max-w-4xl mx-auto p-4 md:px-6 md:py-3.5">
            <div className="flex justify-between items-center mb-3 px-1">
              <div>
                <p className="text-[10px] uppercase font-bold text-slate-400 tracking-widest">{t('booking.grandTotal', 'Tổng thanh toán')}</p>
                <p className={`font-bold text-lg md:text-xl ${isLight ? 'text-[#800020]' : 'text-[#D4AF37]'}`}>
                  {formatCurrency(grandTotal)}
                </p>
              </div>
              <span className="text-[10px] md:text-xs font-semibold text-slate-400">
                {/* Said "Đã gồm cọc & trừ voucher" unconditionally, including when there was
                    no voucher and (always, now) no deposit. */}
                {discountAmount > 0
                  ? t('booking.voucherIncluded', 'Đã trừ voucher')
                  : t('booking.payAtShopShort', 'Thanh toán tại quán')}
              </span>
            </div>

            <button 
              onClick={() => setStep('payment')}
              className={`w-full py-3.5 md:py-4 rounded-xl font-bold text-sm text-white shadow-md flex items-center justify-center gap-2 transition-all ${
                isLight ? 'bg-gradient-to-r from-[#800020] to-[#6B0D1B]' : 'bg-gradient-to-r from-[#B88645] to-[#8B6E4E]'
              }`}
            >
              <span>{t('booking.proceedPayment', 'Tiếp tục thanh toán')} ({formatCurrency(grandTotal)})</span>
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* 4. Bar for Step: PAYMENT */}
      {step === 'payment' && (
        <div className={`fixed bottom-0 left-0 right-0 w-full z-40 border-t shadow-2xl transition-all pb-[env(safe-area-inset-bottom,0px)] ${
          isLight ? 'bg-white/95 backdrop-blur-xl border-red-300' : 'bg-[#120E0C]/95 backdrop-blur-xl border-[#4A3B2C]'
        }`}>
          <div className="w-full max-w-4xl mx-auto p-4 md:px-6 md:py-3.5">
            <button 
              onClick={handleCompleteBookingAndVerify}
              disabled={isSubmitting || !!availabilityError}
              className={`w-full py-3.5 md:py-4 rounded-xl font-bold text-sm text-white shadow-md flex items-center justify-center gap-2 transition-all ${
                isLight ? 'bg-gradient-to-r from-[#800020] to-[#6B0D1B] hover:from-[#6B0D1B] hover:to-[#500A14]' : 'bg-gradient-to-r from-[#B88645] to-[#8B6E4E] hover:from-[#966D38] hover:to-[#735A40]'
              } ${isSubmitting ? 'opacity-80 cursor-wait' : ''}`}
            >
              {isSubmitting ? (
                <Loader2 size={18} className="animate-spin" />
              ) : (
                <CheckCircle2 size={18} />
              )}
              {/* Only `at_store` can be selected, so the button never claims a payment was
                  made. "Tôi đã thanh toán / Hoàn tất" was the label for the other branch. */}
              <span>{t('booking.payAtStoreBtn', 'Xác nhận đặt bàn (Thanh toán tại quán)')}</span>
            </button>
          </div>
        </div>
      )}

      {/* ================= STORE CONFIRMATION LOADING OVERLAY ================= */}
      {isSubmitting && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in">
          <div className={`w-full max-w-md rounded-3xl border p-6 shadow-2xl transition-all text-center flex flex-col items-center animate-in zoom-in-95 ${
            isLight ? 'bg-white border-red-200 text-[#1E1B18]' : 'bg-[#18130F] border-[#4A3B2C] text-[#EBE3DB]'
          }`}>
            {/* Animated Radar Pulse with Coffee Icon */}
            <div className="relative w-24 h-24 flex items-center justify-center my-3">
              <span className="absolute inset-0 rounded-full bg-red-500/20 dark:bg-amber-500/20 animate-ping" />
              <span className="absolute inset-2 rounded-full bg-red-500/10 dark:bg-amber-500/10 animate-pulse" />
              <div className={`relative z-10 w-16 h-16 rounded-2xl border flex items-center justify-center shadow-lg ${
                isLight 
                  ? 'bg-gradient-to-br from-red-50 to-red-100 border-red-300 text-[#800020]' 
                  : 'bg-gradient-to-br from-[#2A2018] to-[#1C1612] border-[#4A3B2C] text-[#D4AF37]'
              }`}>
                {submissionOutcome === 'confirmed' ? (
                  <CheckCircle2 size={32} className="text-emerald-500 animate-bounce" />
                ) : submissionOutcome ? (
                  <X size={32} className="text-rose-500" />
                ) : (
                  <Coffee size={30} className="animate-pulse" />
                )}
              </div>
            </div>

            {/* Main Title Requested by User */}
            <h3 className={`text-lg md:text-xl font-bold mb-1.5 leading-snug px-2 ${
              isLight ? 'text-[#800020]' : 'text-[#D4AF37]'
            }`}>
              {submissionOutcome === 'confirmed'
                ? t('booking.waitingConfirmedTitle', 'Quán đã xác nhận đặt bàn của bạn!')
                : submissionOutcome === 'rejected'
                ? t('booking.waitingRejectedTitle', 'Quán đã từ chối yêu cầu đặt bàn này')
                : submissionOutcome === 'expired'
                ? t('booking.waitingExpiredTitle', 'Quán không phản hồi kịp giờ hẹn')
                : submissionOutcome === 'cancelled'
                ? t('booking.waitingCancelledTitle', 'Yêu cầu đặt bàn đã bị hủy')
                : t('booking.waitingConfirmationTitle', 'Đang gửi đơn, đợi quán xác nhận đặt bàn của bạn...')}
            </h3>

            <p className="text-xs text-slate-500 mb-6 max-w-xs">
              {t('booking.syncingWith', t('booking.syncingWith', 'Đang đồng bộ trực tiếp với quầy pha chế của'))} <span className="font-semibold text-slate-700 dark:text-stone-300">{shop.name}</span>
            </p>

            {/* 3 Step Progress Tracker */}
            <div className={`w-full rounded-2xl p-4 border space-y-3.5 mb-6 text-left ${
              isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-[#120E0C] border-[#2E241B]'
            }`}>
              {/* Step 1 */}
              <div className="flex items-center gap-3">
                <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-xs font-bold transition-all ${
                  submissionStage >= 1
                    ? 'bg-emerald-500 text-white shadow-xs'
                    : 'bg-slate-200 dark:bg-stone-800 text-slate-400'
                }`}>
                  {submissionStage > 1 ? <Check size={13} /> : <Loader2 size={13} className="animate-spin" />}
                </div>
                <span className={`text-xs font-semibold ${
                  submissionStage === 1 ? (isLight ? 'text-[#800020] font-bold' : 'text-[#D4AF37] font-bold') : (submissionStage > 1 ? 'text-slate-600 dark:text-stone-400' : 'text-slate-400')
                }`}>
                  {t('booking.waitingStep1', 'Đang gửi thông tin đặt chỗ đến hệ thống quán...')}
                </span>
              </div>

              {/* Step 2 */}
              <div className="flex items-center gap-3">
                <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-xs font-bold transition-all ${
                  submissionStage >= 2
                    ? 'bg-emerald-500 text-white shadow-xs'
                    : 'bg-slate-200 dark:bg-stone-800 text-slate-400'
                }`}>
                  {submissionStage > 2 ? <Check size={13} /> : submissionStage === 2 ? <Loader2 size={13} className="animate-spin" /> : '2'}
                </div>
                <span className={`text-xs font-semibold ${
                  submissionStage === 2 ? (isLight ? 'text-[#800020] font-bold' : 'text-[#D4AF37] font-bold') : (submissionStage > 2 ? 'text-slate-600 dark:text-stone-400' : 'text-slate-400')
                }`}>
                  {t('booking.waitingStep2', 'Quán đang kiểm tra chỗ ngồi & danh sách món nước...')}
                </span>
              </div>

              {/* Step 3 */}
              <div className="flex items-center gap-3">
                <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 text-xs font-bold transition-all ${
                  submissionOutcome === 'confirmed'
                    ? 'bg-emerald-500 text-white shadow-xs'
                    : submissionOutcome
                    ? 'bg-rose-500 text-white shadow-xs'
                    : 'bg-slate-200 dark:bg-stone-800 text-slate-400'
                }`}>
                  {submissionOutcome === 'confirmed' ? <Check size={13} /> : submissionOutcome ? <X size={13} /> : '3'}
                </div>
                <span className={`text-xs font-semibold ${
                  submissionOutcome === 'confirmed'
                    ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                    : submissionOutcome
                    ? 'text-rose-600 dark:text-rose-400 font-bold'
                    : 'text-slate-400'
                }`}>
                  {submissionOutcome === 'confirmed'
                    ? t('booking.waitingStep3', 'Quán đã xác nhận đặt bàn thành công!')
                    : submissionOutcome
                    ? t('booking.waitingStep3Answered', 'Quán đã phản hồi yêu cầu của bạn')
                    : t('booking.waitingStep3Pending', 'Chờ quán bấm xác nhận hoặc từ chối')}
                </span>
              </div>
            </div>

            {/* Progress Bar */}
            <div className="w-full bg-slate-200 dark:bg-stone-800 h-2 rounded-full overflow-hidden mb-3">
              <div 
                className={`h-full transition-all duration-700 rounded-full ${
                  isLight ? 'bg-gradient-to-r from-[#800020] to-emerald-500' : 'bg-gradient-to-r from-[#D4AF37] to-emerald-500'
                }`}
                /* The bar finishes ONLY on a real answer from the shop. While the request is
                   waiting it holds at 70% — it is not a countdown, and filling it on a timer
                   was how this screen came to claim a confirmation that had not happened. */
                style={{
                  width: submissionOutcome ? '100%' : submissionStage === 1 ? '35%' : '70%'
                }}
              />
            </div>

            <p className="text-[11px] text-slate-400 italic">
              {submissionOutcome === 'confirmed'
                ? t('booking.autoRedirect', 'Đang chuyển đến danh sách đặt bàn của bạn...')
                : submissionOutcome
                ? t('booking.waitingAnswered', 'Bạn có thể chọn giờ khác hoặc quán khác.')
                : t('booking.pleaseWaitShop', 'Màn hình này sẽ giữ nguyên cho đến khi quán xác nhận hoặc từ chối.')}
            </p>

            {/* A guest must never be locked in by a shop that is slow to answer. The request
                stays live either way — leaving here only stops them staring at this screen. */}
            {!submissionOutcome && submissionStage === 2 && waitingBookingId && (
              <button
                type="button"
                onClick={() => {
                  const id = waitingBookingId;
                  setIsSubmitting(false);
                  setWaitingBookingId(null);
                  onNavigate({ name: 'bookings', highlightBookingId: id });
                }}
                className="mt-3 text-[11px] font-semibold underline text-slate-400 hover:text-slate-600 dark:hover:text-stone-300"
              >
                {t('booking.waitInBookings', 'Chờ ở mục Lịch đặt bàn')}
              </button>
            )}

            {submissionOutcome && submissionOutcome !== 'confirmed' && (
              <button
                type="button"
                onClick={() => {
                  setIsSubmitting(false);
                  setSubmissionOutcome(null);
                  setWaitingBookingId(null);
                  setStep('booking');
                }}
                className="mt-4 px-4 py-2 rounded-xl bg-[#800020] text-white text-xs font-bold"
              >
                {t('booking.pickAnotherTime', 'Chọn giờ khác')}
              </button>
            )}
          </div>
        </div>
      )}

    </div>
  );
}
