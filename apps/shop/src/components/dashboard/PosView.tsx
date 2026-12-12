import { useCallback, useEffect, useState } from 'react';
import { Minus, Plus, Printer } from 'lucide-react';
import { useShopCollection } from '../../hooks/useShopCollection';
import { useMoney } from '../../hooks/useMoney';
import { useShopI18n } from '../../i18n/useShopI18n';
import { useApiError } from '../../i18n/apiError';
import { http, shopApi } from '../../services/shopApi';
import { MenuItem } from '../../types/dashboard';
import type { AvailabilityTable } from '@shared/booking';

type Method = 'cash' | 'card' | 'momo' | 'vnpay';
interface Line { key: string; product_id: string; size?: string; name: string; price: number; quantity: number }
interface PosOrder { id: string; source?: 'walk_in'; order_code: string; table_id?: string; booking_id?: string; items: { name: string; price: number; quantity: number }[]; total: number; currency_code?: string; status: string; payment_method: Method; created_at: string }

const METHODS: Method[] = ['cash', 'card', 'momo', 'vnpay'];

/**
 * The till. Prices shown here are only a preview: the server re-prices every line from
 * the menu, and the receipt prints what the server returned.
 */
export default function PosView() {
  const { items: menu, loading, shopId } = useShopCollection<MenuItem>('menu');
  const { money } = useMoney();
  const { t } = useShopI18n();
  const apiError = useApiError();
  const [cart, setCart] = useState<Line[]>([]);
  const [tables, setTables] = useState<AvailabilityTable[]>([]);
  const [tableId, setTableId] = useState('');
  const [method, setMethod] = useState<Method>('cash');
  const [open, setOpen] = useState<PosOrder[]>([]);
  const [receipt, setReceipt] = useState<PosOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadOpen = useCallback(() => {
    if (!shopId) return;
    // Booking pre-orders are settled from the booking itself, so they stay out of the till.
    http.get<{ orders: PosOrder[] }>(`/merchant/shops/${shopId}/orders`)
      .then(r => setOpen(r.orders.filter(o => !o.booking_id && (o.status === 'pending' || o.status === 'preparing' || o.status === 'served'))))
      .catch(e => setError(apiError(e)));
  }, [shopId, apiError]);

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
      setError(apiError(e));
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
      setError(apiError(e));
    }
  };

  if (loading) return <div className="p-10 text-center text-gray-500 text-sm">{t('shop.common.loading')}</div>;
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
        <h2 className="font-bold text-gray-900">{t('shop.pos.cart')}</h2>
        <label className="text-xs font-bold text-gray-500">
          {t('shop.pos.table')}
          <select value={tableId} onChange={e => setTableId(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-2 text-sm font-normal text-gray-900">
            <option value="">{t('shop.pos.noTable')}</option>
            {tables.map(tb => <option key={tb.id} value={tb.id}>{tb.name || tb.id}</option>)}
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
                <li key={o.id} className="flex items-center gap-2 text-sm">
                  <span className="flex-1">{o.source === 'walk_in' ? t('shop.pos.walkIn') : t('shop.pos.appOrder')} · {o.table_id ? `${t('shop.pos.table')} ${o.table_id}` : o.order_code}</span>
                  <span>{money(o.total, o.currency_code)}</span>
                  <button onClick={() => collect(o)} className="rounded-lg bg-gray-900 text-white px-2 py-1 text-xs font-bold">{t('shop.pos.collect')}</button>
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
