import { useCallback, useEffect, useState } from 'react';
import { useShopI18n } from '../../i18n/useShopI18n';
import { useApiError } from '../../i18n/apiError';
import { useShopAuth } from '../../context/ShopAuthContext';
import { AuditEntry, shopApi, StaffMember, StaffRole, STAFF_ROLES } from '../../services/shopApi';

const input = 'rounded-lg border border-gray-200 px-3 py-2 text-sm min-h-[44px]';
const pinOk = (p: string) => /^\d{4,6}$/.test(p);

/** Owner screen: who works the till, their role and PIN, and what was done under each name. */
export default function StaffView() {
  const { activeShop } = useShopAuth();
  const shopId = activeShop?.id;
  const { t, fmtDate } = useShopI18n();
  const apiError = useApiError();
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [log, setLog] = useState<AuditEntry[]>([]);
  const [form, setForm] = useState({ name: '', role: 'cashier' as StaffRole, pin: '' });
  const [pinFor, setPinFor] = useState<{ id: string; pin: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!shopId) return;
    Promise.all([shopApi.listStaff(shopId), shopApi.getAudit(shopId)])
      .then(([s, a]) => { setStaff(s.staff); setLog(a.entries); })
      .catch(e => setError(apiError(e)));
  }, [shopId, apiError]);
  useEffect(load, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await fn(); load(); } catch (e) { setError(apiError(e)); } finally { setBusy(false); }
  };

  if (!shopId) return null;
  const roleLabel = (r: string) => t(`shop.staff.role.${r}`);

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <section className="rounded-xl border border-gray-200 bg-white p-4 flex flex-col gap-3">
        <h2 className="font-bold text-gray-900">{t('shop.nav.staff')}</h2>
        <p className="text-sm text-gray-500">{t('shop.staff.hint')}</p>
        <form
          className="grid gap-2 sm:grid-cols-[1fr_160px_140px_auto]"
          onSubmit={e => { e.preventDefault(); act(async () => { await shopApi.createStaff(shopId, form); setForm({ name: '', role: 'cashier', pin: '' }); }); }}
        >
          <input aria-label={t('shop.staff.name')} placeholder={t('shop.staff.name')} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={input} />
          <select aria-label={t('shop.staff.role')} value={form.role} onChange={e => setForm({ ...form, role: e.target.value as StaffRole })} className={input}>
            {STAFF_ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
          </select>
          <input aria-label={t('shop.staff.pin')} placeholder={t('shop.staff.pin')} inputMode="numeric" autoComplete="off" maxLength={6}
            value={form.pin} onChange={e => setForm({ ...form, pin: e.target.value.replace(/\D/g, '') })} className={input} />
          <button disabled={busy || !form.name.trim() || !pinOk(form.pin)} className="rounded-lg bg-red-600 disabled:opacity-40 text-white font-bold px-4 min-h-[44px]">
            {t('shop.staff.add')}
          </button>
        </form>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}

        {staff.length === 0 ? (
          <p className="text-sm text-gray-500">{t('shop.staff.empty')}</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {staff.map(s => (
              <li key={s.id} className="py-3 flex flex-wrap items-center gap-2">
                <span className={`flex-1 min-w-[120px] font-bold text-sm ${s.active ? 'text-gray-900' : 'text-gray-400 line-through'}`}>{s.name}</span>
                {!s.active && <span className="text-xs text-gray-500">{t('shop.staff.inactive')}</span>}
                <select aria-label={`${t('shop.staff.role')} — ${s.name}`} value={s.role} disabled={busy || !s.active}
                  onChange={e => act(() => shopApi.updateStaff(shopId, s.id, { role: e.target.value as StaffRole }))} className={input}>
                  {STAFF_ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
                </select>
                {pinFor?.id === s.id ? (
                  <span className="flex gap-1">
                    <input aria-label={t('shop.staff.newPin')} placeholder={t('shop.staff.newPin')} inputMode="numeric" autoComplete="off" maxLength={6} autoFocus
                      value={pinFor.pin} onChange={e => setPinFor({ id: s.id, pin: e.target.value.replace(/\D/g, '') })} className={`${input} w-28`} />
                    <button disabled={busy || !pinOk(pinFor.pin)} onClick={() => act(async () => { await shopApi.updateStaff(shopId, s.id, { pin: pinFor.pin }); setPinFor(null); })}
                      className="rounded-lg bg-gray-900 disabled:opacity-40 text-white text-xs font-bold px-3 min-h-[44px]">{t('shop.staff.save')}</button>
                    <button onClick={() => setPinFor(null)} className="rounded-lg bg-gray-100 text-xs font-bold px-3 min-h-[44px]">{t('shop.staff.cancel')}</button>
                  </span>
                ) : (
                  <button disabled={busy || !s.active} onClick={() => setPinFor({ id: s.id, pin: '' })} className="rounded-lg bg-gray-100 disabled:opacity-40 text-xs font-bold px-3 min-h-[44px]">{t('shop.staff.resetPin')}</button>
                )}
                <button disabled={busy} onClick={() => act(() => shopApi.updateStaff(shopId, s.id, { active: !s.active }))}
                  className="rounded-lg border border-gray-200 text-xs font-bold px-3 min-h-[44px]">
                  {s.active ? t('shop.staff.deactivate') : t('shop.staff.activate')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-4 flex flex-col gap-2">
        <h2 className="font-bold text-gray-900">{t('shop.staff.audit')}</h2>
        {log.length === 0 ? (
          <p className="text-sm text-gray-500">{t('shop.staff.auditEmpty')}</p>
        ) : (
          <ul className="divide-y divide-gray-100 text-sm">
            {log.map(e => (
              <li key={e.id} className="py-2 flex flex-wrap gap-x-3 gap-y-1">
                <span className="text-gray-500 tabular-nums">{fmtDate(e.at)} {new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                <span className="font-bold">{e.staff_name || t('shop.staff.owner')}</span>
                <span>{t(`shop.audit.${e.action}`, e.action)}</span>
                {e.reason && <span className="text-gray-500">“{e.reason}”</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
