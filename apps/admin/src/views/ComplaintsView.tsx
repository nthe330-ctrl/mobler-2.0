import { useEffect, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { localizeTableName } from '@shared/tableName';
import { http, fmtTime } from '../api';

// i18n-exempt-start: the admin tool is Vietnamese-only (MOBLER support staff).
const REASON: Record<string, string> = {
  no_table_on_arrival: 'Đã đến nhưng không có bàn',
  wrong_no_show: 'Bị ghi "không đến" sai',
  shop_cancelled: 'Quán huỷ / từ chối không rõ lý do',
  other: 'Lý do khác',
  shop_report: 'Quán báo cáo nghi ngờ phá hoại'
};
const STATUS: Record<string, string> = { open: 'Đang mở', resolved: 'Đã xử lý', rejected: 'Không chấp nhận' };
const BOOKING: Record<string, string> = {
  pending: 'Chờ xác nhận', confirmed: 'Đã xác nhận', cancelled: 'Đã huỷ', no_show: 'Không đến',
  rejected: 'Quán từ chối', expired: 'Hết hạn', checked_in: 'Đã nhận bàn', completed: 'Hoàn tất'
};

/** MOBLER support's inbox of booking complaints: the list, then one conversation with the guest's details. */
export default function ComplaintsView({ onOpenUser, onChanged }: { onOpenUser: (id: string) => void; onChanged: () => void }) {
  const [filter, setFilter] = useState<'open' | 'closed' | 'all'>('open');
  const [list, setList] = useState<any[] | null>(null);
  const [current, setCurrent] = useState<any>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => http.get<{ complaints: any[] }>(`/admin/complaints?status=${filter}`).then(r => setList(r.complaints)).catch(e => setError(e.message));
  useEffect(() => { setList(null); load(); }, [filter]);

  const open = (id: string) => http.get<{ complaint: any }>(`/admin/complaints/${id}`).then(r => { setCurrent(r.complaint); setText(''); setError(null); }).catch(e => setError(e.message));
  const act = async (path: string, body: object) => {
    setBusy(true);
    setError(null);
    try {
      setCurrent((await http.post<{ complaint: any }>(`/admin/complaints/${current.id}/${path}`, body)).complaint);
      setText('');
      load();
      onChanged();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const tab = (id: typeof filter, label: string) => (
    <button onClick={() => setFilter(id)} className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${filter === id ? 'bg-slate-900 text-white' : 'bg-white border'}`}>{label}</button>
  );

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-black">Khiếu nại đặt bàn</h1>
      <div className="flex gap-2">{tab('open', 'Đang mở')}{tab('closed', 'Đã đóng')}{tab('all', 'Tất cả')}</div>
      {error && <p role="alert" className="text-sm rounded-xl px-3 py-2 bg-rose-50 text-rose-700 border border-rose-200">{error}</p>}
      <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-4 items-start">
        <ul className="bg-white rounded-2xl border divide-y">
          {!list && <li className="p-4 text-gray-500 flex items-center gap-2"><Loader2 size={16} className="animate-spin" /> Đang tải…</li>}
          {list?.length === 0 && <li className="p-4 text-gray-500">Không có khiếu nại.</li>}
          {list?.map(c => (
            <li key={c.id}>
              <button onClick={() => open(c.id)} className={`w-full text-left p-3 hover:bg-gray-50 ${current?.id === c.id ? 'bg-gray-50' : ''}`}>
                <div className="flex justify-between gap-2 text-sm">
                  <span className="font-bold truncate">{c.customer.name || c.user_id}</span>
                  <span className="text-xs text-gray-500 shrink-0">{fmtTime(c.updated_at)}</span>
                </div>
                <p className="text-xs text-gray-600">{REASON[c.reason] || c.reason} · {c.booking?.shop_name} {c.booking?.date} {c.booking?.time}</p>
                <p className="text-[11px] text-gray-500">{STATUS[c.status]} · {c.messages.length} tin nhắn</p>
              </button>
            </li>
          ))}
        </ul>

        {current && (
          <section className="bg-white rounded-2xl border p-4 space-y-4">
            <div className="grid sm:grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-xs font-bold text-gray-500">Khách hàng</p>
                <p className="font-bold">{current.customer.name}</p>
                <p>{current.customer.phone || '—'}</p>
                <p>{current.customer.email || '—'}</p>
                <p>Điểm tín nhiệm: <b>{current.customer.credit_score ?? '—'}</b>{current.customer.credit_locked_until && ` (khoá đến ${fmtTime(current.customer.credit_locked_until)})`}</p>
                <button onClick={() => onOpenUser(current.user_id)} className="mt-1 text-xs font-bold underline">Mở hồ sơ khách (hoàn điểm tín nhiệm)</button>
              </div>
              <div>
                <p className="text-xs font-bold text-gray-500">Lượt đặt {current.booking_id}</p>
                <p className="font-bold">{current.booking?.shop_name}</p>
                <p>{current.booking?.date} {current.booking?.time} · {current.booking?.guests} khách · {current.booking?.table_name ? localizeTableName(current.booking.table_name, (_k, fb) => fb) : 'chưa có bàn'}</p>
                <p>Trạng thái: <b>{BOOKING[current.booking?.status] || current.booking?.status}</b> (lúc khiếu nại: {BOOKING[current.booking_status_at_open] || current.booking_status_at_open})</p>
                <p>Lý do: <b>{REASON[current.reason]}</b></p>
              </div>
            </div>
            <details className="text-xs">
              <summary className="cursor-pointer font-bold">Lịch sử lượt đặt</summary>
              <ul className="mt-1 space-y-0.5">
                {(current.booking?.status_history || []).map((h: any, i: number) => (
                  <li key={i}>{fmtTime(h.at)} · {BOOKING[h.status] || h.status} · {h.by}{h.note ? ` · ${h.note}` : ''}</li>
                ))}
              </ul>
            </details>
            <ul className="space-y-2" aria-live="polite">
              {current.messages.length === 0 && <li className="text-sm text-gray-500">Khách chưa ghi thêm gì.</li>}
              {current.messages.map((m: any, i: number) => (
                <li key={i} className={`rounded-xl px-3 py-2 text-sm max-w-[85%] ${m.from === 'support' ? 'ml-auto bg-slate-900 text-white' : 'bg-gray-100'}`}>
                  <p className="text-[11px] opacity-70">{m.from === 'support' ? `Tổng đài · ${m.author_name}` : m.from === 'shop' ? `Quán · ${m.author_name || ''}` : 'Khách'} · {fmtTime(m.at)}</p>
                  <p className="whitespace-pre-wrap">{m.text}</p>
                </li>
              ))}
            </ul>
            {current.status === 'open' ? (
              <div className="space-y-2">
                <textarea value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={1000} aria-label="Trả lời khách"
                  placeholder="Trả lời khách…" className="w-full rounded-xl border px-3 py-2 text-sm" />
                <div className="flex flex-wrap gap-2">
                  <button disabled={busy || !text.trim()} onClick={() => act('messages', { text: text.trim() })}
                    className="px-3 py-2 rounded-xl bg-slate-900 text-white text-sm font-bold flex items-center gap-1.5 disabled:opacity-50"><Send size={14} /> Gửi</button>
                  <button disabled={busy} onClick={() => act('close', { outcome: 'resolved', text: text.trim() })}
                    className="px-3 py-2 rounded-xl bg-emerald-600 text-white text-sm font-bold disabled:opacity-50">Đóng: đã xử lý</button>
                  <button disabled={busy} onClick={() => act('close', { outcome: 'rejected', text: text.trim() })}
                    className="px-3 py-2 rounded-xl bg-rose-600 text-white text-sm font-bold disabled:opacity-50">Đóng: không chấp nhận</button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-gray-600">{STATUS[current.status]} bởi {current.closed_by} lúc {fmtTime(current.closed_at)}.</p>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
// i18n-exempt-end
