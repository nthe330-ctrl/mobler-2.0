import { Fragment, useCallback, useEffect, useState } from 'react';
import { Minus, Plus, Printer, UserRound } from 'lucide-react';
import { useShopCollection } from '../../hooks/useShopCollection';
import { useMoney } from '../../hooks/useMoney';
import { useShopI18n } from '../../i18n/useShopI18n';
import { useApiError } from '../../i18n/apiError';
import { http, shopApi, StaffMember } from '../../services/shopApi';
import { MenuItem } from '../../types/dashboard';
import type { AvailabilityTable } from '@shared/booking';

type Method = 'cash' | 'card' | 'momo' | 'vnpay';
interface Line { key: string; product_id: string; size?: string; name: string; price: number; quantity: number }
interface PosOrder { refund?: { amount: number; reason: string }; payment_status?: string; id: string; source?: 'walk_in'; order_code: string; table_id?: string; booking_id?: string; session_id?: string; discount?: number; items: { name: string; price: number; quantity: number }[]; total: number; currency_code?: string; status: string; payment_method: Method; created_at: string }

const METHODS: Method[] = ['cash', 'card', 'momo', 'vnpay'];
const STAFF_HEADER = 'X-Staff-Session';
const sessionKey = (shopId: string) => `mobler_staff_session:${shopId}`;
type TillUser = { session: string; staff: StaffMember };

function readTillUser(shopId: string): TillUser | null {
  try { return JSON.parse(sessionStorage.getItem(sessionKey(shopId)) || 'null'); } catch { return null; }
}
function writeTillUser(shopId: string, u: TillUser | null) {
  try { if (u) sessionStorage.setItem(sessionKey(shopId), JSON.stringify(u)); else sessionStorage.removeItem(sessionKey(shopId)); } catch { /* private mode: session lives in memory only */ }
}

/** "Who is at the till?" — staff list, then a PIN pad. Shown only once the shop has staff. */
function PinGate({ shopId, staff, onSignedIn }: { shopId: string; staff: StaffMember[]; onSignedIn: (u: TillUser) => void }) {
  const { t, tf } = useShopI18n();
  const apiError = useApiError();
  const [who, setWho] = useState<StaffMember | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!who || busy) return;
    setBusy(true);
    setError('');
    try { onSignedIn(await shopApi.staffLogin(shopId, who.id, pin)); } catch (e) { setError(apiError(e)); setPin(''); } finally { setBusy(false); }
  };
  const key = 'rounded-xl bg-gray-100 hover:bg-gray-200 text-xl font-bold min-h-[56px]';
  return (
    <div className="mx-auto max-w-sm rounded-xl border border-gray-200 bg-white p-5 flex flex-col gap-4">
      {!who ? (
        <>
          <h2 className="font-bold text-gray-900">{t('shop.pos.who')}</h2>
          <ul className="grid grid-cols-2 gap-2">
            {staff.map(s => (
              <li key={s.id}>
                <button onClick={() => setWho(s)} className="w-full rounded-xl border border-gray-200 p-3 text-left min-h-[56px]">
                  <span className="block font-bold text-sm">{s.name}</span>
                  <span className="block text-xs text-gray-500">{t(`shop.staff.role.${s.role}`)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <form onSubmit={e => { e.preventDefault(); submit(); }} className="flex flex-col gap-3">
          <h2 className="font-bold text-gray-900">{tf('shop.pos.enterPin', { name: who.name })}</h2>
          <input aria-label={t('shop.staff.pin')} type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={6}
            value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))}
            className="rounded-xl border border-gray-200 px-3 py-3 text-center text-2xl tracking-[0.5em] min-h-[56px]" />
          <div className="grid grid-cols-3 gap-2">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(d => (
              <button type="button" key={d} onClick={() => setPin(p => (p + d).slice(0, 6))} className={key}>{d}</button>
            ))}
            <button type="button" onClick={() => { setWho(null); setPin(''); setError(''); }} className="rounded-xl bg-gray-100 text-sm font-bold min-h-[56px]">{t('shop.pos.back')}</button>
            <button type="button" onClick={() => setPin(p => (p + '0').slice(0, 6))} className={key}>0</button>
            <button type="button" aria-label="⌫" onClick={() => setPin(p => p.slice(0, -1))} className={key}>⌫</button>
          </div>
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <button disabled={busy || pin.length < 4} className="rounded-xl bg-red-600 disabled:opacity-40 text-white font-bold min-h-[52px]">{t('shop.pos.signIn')}</button>
        </form>
      )}
    </div>
  );
}

/**
 * The till. Prices shown here are only a preview: the server re-prices every line from
 * the menu, and the receipt prints what the server returned.
 */
export default function PosView({ initialTableId }: { initialTableId?: string | null }) {
  const { items: menu, loading, shopId } = useShopCollection<MenuItem>('menu');
  const { money } = useMoney();
  const { t } = useShopI18n();
  const apiError = useApiError();
  const [cart, setCart] = useState<Line[]>([]);
  const [tables, setTables] = useState<AvailabilityTable[]>([]);
  const [tableId, setTableId] = useState(initialTableId || '');
  const [method, setMethod] = useState<Method>('cash');
  const [open, setOpen] = useState<PosOrder[]>([]);
  const [paid, setPaid] = useState<PosOrder[]>([]);
  /** The paid order being refunded, with the reason typed so far. */
  const [refunding, setRefunding] = useState<{ id: string; reason: string } | null>(null);
  const [receipt, setReceipt] = useState<PosOrder | null>(null);
  /** The open order being split: how many of each line move to the new bill. */
  const [splitting, setSplitting] = useState<{ id: string; take: number[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [staff, setStaff] = useState<StaffMember[] | null>(null);
  const [tillUser, setTillUser] = useState<TillUser | null>(null);

  // The staff session is sent only while the till is on screen; dashboard screens act as the owner.
  useEffect(() => {
    if (!shopId) return;
    const saved = readTillUser(shopId);
    setTillUser(saved);
    shopApi.listStaff(shopId).then(r => setStaff(r.staff.filter(s => s.active))).catch(() => setStaff([]));
    return () => http.setHeader(STAFF_HEADER, null);
  }, [shopId]);
  useEffect(() => { http.setHeader(STAFF_HEADER, tillUser?.session ?? null); }, [tillUser]);
  const signOut = useCallback(() => { if (shopId) writeTillUser(shopId, null); setTillUser(null); }, [shopId]);
  /** A session the server no longer honours (PIN changed, shift over) sends the till back to the PIN pad. */
  const fail = useCallback((e: any) => { if (e?.code === 'STAFF_SESSION_INVALID') signOut(); setError(apiError(e)); }, [signOut, apiError]);

  const loadOpen = useCallback(() => {
    if (!shopId) return;
    // Booking pre-orders are settled from the booking itself, so they stay out of the till.
    http.get<{ orders: PosOrder[] }>(`/merchant/shops/${shopId}/orders`)
      .then(r => {
        setOpen(r.orders.filter(o => !o.booking_id && (o.status === 'pending' || o.status === 'preparing' || o.status === 'served')));
        const today = new Date().toDateString();
        setPaid(r.orders.filter(o => o.status === 'paid' && new Date(o.created_at).toDateString() === today).slice(-8).reverse());
      })
      .catch(fail);
  }, [shopId, fail]);

  useEffect(() => {
    if (!shopId) return;
    loadOpen();
    shopApi.getTables(shopId, new Date().toISOString().slice(0, 10)).then(r => setTables(r.tables)).catch(() => setTables([]));
  }, [shopId, loadOpen]);

  // Print once the receipt is in the DOM; index.css hides everything else while printing.
  useEffect(() => {
    if (receipt) window.print();
  }, [receipt]);

  const add = (item: MenuItem, size?: { sizeCode: string; name: string; price: number }) => {
    const key = `${item.id}|${size?.sizeCode || ''}`;
    setCart(c => c.some(l => l.key === key)
      ? c.map(l => (l.key === key ? { ...l, quantity: l.quantity + 1 } : l))
      : [...c, { key, product_id: item.id, size: size?.sizeCode, name: size ? `${item.name} (${size.name})` : item.name, price: size ? size.price : item.price, quantity: 1 }]);
  };
  const bump = (key: string, d: number) => setCart(c => c.map(l => (l.key === key ? { ...l, quantity: l.quantity + d } : l)).filter(l => l.quantity > 0));
  const total = cart.reduce((s, l) => s + l.price * l.quantity, 0);

  const submit = async (paid: boolean) => {
    if (!shopId || !cart.length || busy) return;
    setBusy(true);
    setError('');
    try {
      const { order } = await http.post<{ order: PosOrder }>(`/merchant/shops/${shopId}/pos-orders`, {
        items: cart.map(l => ({ product_id: l.product_id, size: l.size, quantity: l.quantity })),
        table_id: tableId || undefined,
        payment_method: method,
        paid
      });
      setCart([]);
      if (paid) setReceipt(order);
      else loadOpen();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const collect = async (o: PosOrder) => {
    try {
      const { order } = await http.put<{ order: PosOrder }>(`/merchant/orders/${o.id}/status`, { status: 'paid' });
      setReceipt(order);
      loadOpen();
    } catch (e) {
      fail(e);
    }
  };

  /** Refund a paid order (manager and up, with a reason); the server checks the role. */
  const refund = async () => {
    if (!refunding?.reason.trim()) return;
    try {
      await http.post(`/merchant/orders/${refunding.id}/refund`, { reason: refunding.reason.trim() });
      setRefunding(null);
      loadOpen();
    } catch (e) {
      fail(e);
    }
  };

  /** Split (F04) and merge (F03) move lines between bills of one party; the server keeps the money whole. */
  const change = async (path: string, body: unknown) => {
    try {
      await http.post(`/merchant/shops/${shopId}/orders/${path}`, body);
      setSplitting(null);
      loadOpen();
    } catch (e) {
      fail(e);
    }
  };

  if (loading || staff === null) return <div className="p-10 text-center text-gray-500 text-sm">{t('shop.common.loading')}</div>;
  // No staff yet: the till runs as the owner, exactly as before.
  if (shopId && staff.length > 0 && !tillUser) {
    return <PinGate shopId={shopId} staff={staff} onSignedIn={u => { writeTillUser(shopId, u); setTillUser(u); setError(''); }} />;
  }
  const available = menu.filter(m => m.isAvailable);

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <section aria-label={t('shop.nav.pos')} className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 content-start">
        {available.length === 0 && <p className="col-span-full text-sm text-gray-500">{t('shop.pos.emptyMenu')}</p>}
        {available.map(item => (
          <div key={item.id} className="rounded-xl border border-gray-200 bg-white p-3 flex flex-col gap-2">
            <p className="font-bold text-sm text-gray-900">{item.name}</p>
            {item.allowSizeCustomization && item.sizeOptions?.length ? (
              <div className="flex flex-wrap gap-1">
                {item.sizeOptions.map(s => (
                  <button key={s.sizeCode} onClick={() => add(item, s)} className="flex-1 rounded-lg bg-gray-100 hover:bg-gray-200 px-2 py-2 text-xs font-bold">
                    {s.name} · {money(s.price)}
                  </button>
                ))}
              </div>
            ) : (
              <button onClick={() => add(item)} className="rounded-lg bg-gray-100 hover:bg-gray-200 px-2 py-2 text-xs font-bold">{money(item.price)}</button>
            )}
          </div>
        ))}
      </section>

      <aside className="rounded-xl border border-gray-200 bg-white p-4 flex flex-col gap-3 lg:sticky lg:top-4 self-start">
        {tillUser && (
          <div className="flex items-center gap-2 text-sm">
            <UserRound size={16} className="text-gray-500" />
            <span className="flex-1 font-bold">{tillUser.staff.name} · {t(`shop.staff.role.${tillUser.staff.role}`)}</span>
            <button onClick={signOut} className="rounded-lg bg-gray-100 px-3 text-xs font-bold min-h-[44px]">{t('shop.pos.switchUser')}</button>
          </div>
        )}
        <h2 className="font-bold text-gray-900">{t('shop.pos.cart')}</h2>
        <label className="text-xs font-bold text-gray-500">
          {t('shop.pos.table')}
          <select value={tableId} onChange={e => setTableId(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-2 text-sm font-normal text-gray-900">
            <option value="">{t('shop.pos.noTable')}</option>
            {tables.map(tb => <option key={tb.id} value={tb.id}>{tb.code}</option>)}
          </select>
        </label>
        {cart.length === 0 && <p className="text-sm text-gray-500">{t('shop.pos.cartEmpty')}</p>}
        <ul className="flex flex-col gap-2">
          {cart.map(l => (
            <li key={l.key} className="flex items-center gap-2 text-sm">
              <span className="flex-1">{l.name}</span>
              <button aria-label="-" onClick={() => bump(l.key, -1)} className="rounded bg-gray-100 p-1"><Minus size={14} /></button>
              <span className="w-6 text-center font-bold">{l.quantity}</span>
              <button aria-label="+" onClick={() => bump(l.key, 1)} className="rounded bg-gray-100 p-1"><Plus size={14} /></button>
              <span className="w-20 text-right">{money(l.price * l.quantity)}</span>
            </li>
          ))}
        </ul>
        <div className="flex justify-between border-t border-gray-100 pt-2 font-bold">
          <span>{t('shop.pos.total')}</span><span>{money(total)}</span>
        </div>
        <div role="radiogroup" className="grid grid-cols-4 gap-1">
          {METHODS.map(m => (
            <button key={m} role="radio" aria-checked={method === m} onClick={() => setMethod(m)}
              className={`rounded-lg px-1 py-2 text-xs font-bold ${method === m ? 'bg-gray-900 text-white' : 'bg-gray-100'}`}>
              {t(`shop.pos.method.${m}`)}
            </button>
          ))}
        </div>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <button disabled={!cart.length || busy} onClick={() => submit(true)} className="rounded-xl bg-red-600 disabled:opacity-40 text-white font-bold py-3 flex items-center justify-center gap-2">
          <Printer size={16} /> {t('shop.pos.payNow')}
        </button>
        <button disabled={!cart.length || busy} onClick={() => submit(false)} className="rounded-xl border border-gray-200 disabled:opacity-40 font-bold py-2 text-sm">
          {t('shop.pos.saveOpen')}
        </button>

        {open.length > 0 && (
          <div className="border-t border-gray-100 pt-3">
            <h3 className="text-xs font-bold text-gray-500 mb-2">{t('shop.pos.openOrders')}</h3>
            <ul className="flex flex-col gap-2">
              {open.map(o => (
                <Fragment key={o.id}>
                <li className="flex items-center gap-2 text-sm flex-wrap">
                  <span className="flex-1">{o.source === 'walk_in' ? t('shop.pos.walkIn') : t('shop.pos.appOrder')} · {o.table_id ? `${t('shop.pos.table')} ${tables.find(tb => tb.id === o.table_id)?.code || o.table_id}` : o.order_code}</span>
                  <span>{money(o.total, o.currency_code)}</span>
                  <button onClick={() => collect(o)} className="rounded-lg bg-gray-900 text-white px-2 py-1 text-xs font-bold">{t('shop.pos.collect')}</button>
                  {o.session_id && !o.discount && (o.items.length > 1 || o.items[0]?.quantity > 1) && (
                    <button onClick={() => setSplitting(sp => (sp?.id === o.id ? null : { id: o.id, take: o.items.map(() => 0) }))}
                      aria-expanded={splitting?.id === o.id} className="rounded-lg bg-gray-100 px-2 py-1 text-xs font-bold">{t('shop.pos.split')}</button>
                  )}
                  {(() => {
                    const into = open.find(x => x.id !== o.id && x.session_id && x.session_id === o.session_id);
                    return into && <button onClick={() => change(`${o.id}/merge`, { into_order_id: into.id })} title={into.order_code}
                      className="rounded-lg bg-gray-100 px-2 py-1 text-xs font-bold">{t('shop.pos.mergeBill')}</button>;
                  })()}
                </li>
                {splitting?.id === o.id && (
                  <li className="rounded-lg bg-gray-50 p-2 text-xs flex flex-col gap-1">
                    {o.items.map((it, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <span className="flex-1">{it.name} ×{it.quantity}</span>
                        <button aria-label="-" onClick={() => setSplitting(sp => sp && { ...sp, take: sp.take.map((q, j) => (j === i ? Math.max(0, q - 1) : q)) })} className="rounded bg-white border px-2">−</button>
                        <span className="w-5 text-center" aria-live="polite">{splitting.take[i]}</span>
                        <button aria-label="+" onClick={() => setSplitting(sp => sp && { ...sp, take: sp.take.map((q, j) => (j === i ? Math.min(it.quantity, q + 1) : q)) })} className="rounded bg-white border px-2">+</button>
                      </div>
                    ))}
                    <button disabled={!splitting.take.some(q => q > 0) || o.items.every((it, i) => splitting.take[i] === it.quantity)}
                      onClick={() => change(`${o.id}/split`, { lines: splitting.take.flatMap((quantity, index) => (quantity ? [{ index, quantity }] : [])) })}
                      className="mt-1 rounded-lg bg-gray-900 text-white py-1.5 font-bold disabled:opacity-40">{t('shop.pos.splitConfirm')}</button>
                  </li>
                )}
                </Fragment>
              ))}
            </ul>
          </div>
        )}

        {paid.length > 0 && (
          <div className="border-t border-gray-100 pt-3">
            <h3 className="text-xs font-bold text-gray-500 mb-2">{t('shop.pos.paidToday')}</h3>
            <ul className="flex flex-col gap-2">
              {paid.map(o => (
                <li key={o.id} className="text-sm flex flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <span className="flex-1">{o.order_code}</span>
                    <span className={o.refund ? 'line-through text-gray-400' : ''}>{money(o.total, o.currency_code)}</span>
                    {o.refund
                      ? <span className="text-xs font-bold text-gray-500">{t('shop.pos.refunded')}</span>
                      : <button onClick={() => setRefunding(r => (r?.id === o.id ? null : { id: o.id, reason: '' }))} aria-expanded={refunding?.id === o.id}
                          className="rounded-lg bg-gray-100 px-2 py-1 text-xs font-bold">{t('shop.pos.refund')}</button>}
                  </div>
                  {refunding?.id === o.id && (
                    <div className="flex gap-2">
                      <input value={refunding.reason} onChange={e => setRefunding({ id: o.id, reason: e.target.value })} maxLength={300}
                        placeholder={t('shop.pos.refundReason')} aria-label={t('shop.pos.refundReason')}
                        className="flex-1 rounded-lg border border-gray-200 px-2 py-1 text-xs" />
                      <button onClick={refund} disabled={!refunding.reason.trim()} className="rounded-lg bg-red-600 text-white px-2 py-1 text-xs font-bold disabled:opacity-40">{t('shop.pos.refundConfirm')}</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </aside>

      {receipt && (
        <div id="pos-receipt" className="hidden print:block">
          <p style={{ textAlign: 'center', fontWeight: 700 }}>{receipt.order_code}</p>
          <p style={{ textAlign: 'center' }}>{new Date(receipt.created_at).toLocaleString()}</p>
          {receipt.source === 'walk_in' && <p style={{ textAlign: 'center' }}>{t('shop.pos.walkIn')}</p>}
          {receipt.items.map((i, n) => (
            <p key={n} style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>{i.quantity} × {i.name}</span><span>{money(i.price * i.quantity, receipt.currency_code)}</span>
            </p>
          ))}
          <p style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, borderTop: '1px dashed #000' }}>
            <span>{t('shop.pos.total')}</span><span>{money(receipt.total, receipt.currency_code)}</span>
          </p>
          <p>{t(`shop.pos.method.${receipt.payment_method}`)}</p>
          <p style={{ textAlign: 'center' }}>{t('shop.pos.thanks')}</p>
        </div>
      )}
    </div>
  );
}
