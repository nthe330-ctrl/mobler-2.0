/**
 * The shop's address, picked rather than typed.
 *
 * One free-text box could not be searched, filtered or compared, and nothing in it placed the
 * shop on a map — the coordinates came only from the browser's "use my location" button, so a
 * shop that declined that prompt stayed invisible to customers for good.
 *
 * The level names come from the server, because they are not the same everywhere: Vietnam
 * abolished quận/huyện on 1 July 2025 (Resolution 202/2025/QH15), so level 2 is phường/xã
 * there and 區 in Taiwan. Hard-coding "Quận" would ask a Vietnamese shop for a unit that no
 * longer exists.
 *
 * Only level 1 is fetched up front; level 2 is fetched for the chosen level 1. The whole
 * dataset is ~148 KB and a shop uses one row of it.
 */
import { useCallback, useEffect, useState } from 'react';
import { MapPin, Loader2 } from 'lucide-react';
import { http } from '../../services/shopApi';
import { useShopI18n } from '../../i18n/useShopI18n';
import { useApiError } from '../../i18n/apiError';

export interface AddressValue {
  country: string;
  level1Id: string;
  level2Id: string;
  detail: string;
}

interface Division {
  id: string;
  name: string;
}

interface CountryMeta {
  code: string;
  nameKey: string;
  level1Key: string;
  level2Key: string;
  nameFallback: string;
  level1Fallback: string;
  level2Fallback: string;
}

interface Props {
  value: AddressValue;
  onChange: (next: AddressValue) => void;
  /** Rendered under the fields: the single line a customer will actually read. */
  preview?: string;
  inputCls: string;
  disabled?: boolean;
}

export default function AddressPicker({ value, onChange, preview, inputCls, disabled }: Props) {
  const { t } = useShopI18n();
  const [countries, setCountries] = useState<CountryMeta[]>([]);
  const [level1, setLevel1] = useState<Division[]>([]);
  const [level2, setLevel2] = useState<Division[]>([]);
  const [loading, setLoading] = useState(false);
  // A failed lookup used to leave an empty list with no message, so the shop could never
  // pick a country and could never save. Keep the failure and offer a retry instead.
  const [failure, setFailure] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const apiError = useApiError();

  useEffect(() => {
    let alive = true;
    http
      .get<{ countries: CountryMeta[] }>('/geo/countries')
      .then(r => alive && setCountries(r.countries || []))
      .catch(e => alive && setFailure(e));
    return () => {
      alive = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (!value.country) {
      setLevel1([]);
      return;
    }
    let alive = true;
    setLoading(true);
    http
      .get<{ level1: Division[] }>(`/geo/${value.country}/level1`)
      .then(r => alive && setLevel1(r.level1 || []))
      .catch(e => alive && setFailure(e))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [value.country, attempt]);

  useEffect(() => {
    if (!value.country || !value.level1Id) {
      setLevel2([]);
      return;
    }
    let alive = true;
    setLoading(true);
    http
      .get<{ level2: Division[] }>(`/geo/${value.country}/level1/${value.level1Id}/level2`)
      .then(r => alive && setLevel2(r.level2 || []))
      .catch(e => alive && setFailure(e))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [value.country, value.level1Id, attempt]);

  const meta = countries.find(c => c.code === value.country);

  /* Changing a level clears everything under it: a ward id from another province is not a
     narrower answer, it is a wrong one, and the server would reject it anyway. */
  const setCountry = useCallback(
    (code: string) => onChange({ country: code, level1Id: '', level2Id: '', detail: value.detail }),
    [onChange, value.detail]
  );
  const setLevel1Id = useCallback(
    (id: string) => onChange({ ...value, level1Id: id, level2Id: '' }),
    [onChange, value]
  );

  const label = (text: string) => (
    <span className="block text-xs font-bold text-gray-700 mb-1.5">{text}</span>
  );

  return (
    <div className="md:col-span-2 space-y-3">
      {failure != null && (
        <div role="alert" className="flex items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          <span className="flex-1">{apiError(failure)}</span>
          <button type="button" onClick={() => { setFailure(null); setAttempt(a => a + 1); }} className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-bold text-white">
            {t('shop.common.retry')}
          </button>
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <label>
          {label(t('shop.profile.addrCountry', 'Quốc gia / Lãnh thổ'))}
          <select
            className={inputCls}
            value={value.country}
            disabled={disabled}
            onChange={e => setCountry(e.target.value)}
          >
            <option value="">{t('shop.profile.addrPickCountry', '— Chọn quốc gia —')}</option>
            {countries.map(c => (
              <option key={c.code} value={c.code}>
                {t(c.nameKey, c.nameFallback)}
              </option>
            ))}
          </select>
        </label>

        <label>
          {label(meta ? t(meta.level1Key, meta.level1Fallback) : t('shop.profile.addrLevel1', 'Tỉnh / Thành phố'))}
          <select
            className={inputCls}
            value={value.level1Id}
            disabled={disabled || !value.country}
            onChange={e => setLevel1Id(e.target.value)}
          >
            <option value="">{t('shop.profile.addrPick', '— Chọn —')}</option>
            {level1.map(d => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>

        <label>
          {label(meta ? t(meta.level2Key, meta.level2Fallback) : t('shop.profile.addrLevel2', 'Phường / Xã'))}
          <select
            className={inputCls}
            value={value.level2Id}
            disabled={disabled || !value.level1Id}
            onChange={e => onChange({ ...value, level2Id: e.target.value })}
          >
            <option value="">{t('shop.profile.addrPick', '— Chọn —')}</option>
            {level2.map(d => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block">
        {label(t('shop.profile.addrDetail', 'Địa chỉ chi tiết (số nhà, tên đường)'))}
        <input
          className={inputCls}
          value={value.detail}
          disabled={disabled}
          maxLength={200}
          placeholder={t('shop.profile.addrDetailHint', 'Ví dụ: 27 Ngô Đức Kế')}
          onChange={e => onChange({ ...value, detail: e.target.value })}
        />
      </label>

      {(preview || loading) && (
        <p className="text-[11px] text-gray-500 flex items-center gap-1.5">
          {loading ? (
            <Loader2 size={12} className="animate-spin" />
          ) : (
            <MapPin size={12} className="text-gray-400" />
          )}
          {preview}
        </p>
      )}
    </div>
  );
}
