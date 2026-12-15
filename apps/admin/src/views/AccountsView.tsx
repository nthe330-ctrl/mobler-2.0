/**
 * Customers, shops and the admin action log. Every action here is recorded server-side;
 * the screens only ask for confirmation and a reason. Phone and email appear on detail
 * pages only, never in lists.
 */
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Eye, Loader2 } from 'lucide-react';
import { http, fmtTime } from '../api';

const BOOKING_STATUSES = ['pending', 'confirmed', 'arrived', 'completed', 'no_show', 'cancelled', 'rejected', 'expired'];
const CREDIT_REASONS: Record<string, string> = {
  SYSTEM_ERROR: 'Lỗi hệ thống',
  SHOP_WRONG_CONFIRM: 'Quán xác nhận sai',
  NOTICE_NOT_DELIVERED: 'Thông báo không đến kịp',
  OTHER: 'Khác (ghi mô tả)'
};
const ACTION_LABEL: Record<string, string> = {
  view_customer_history: 'Xem lịch sử khách',
  disable_account: 'Khóa tài khoản',
  enable_account: 'Mở khóa tài khoản',
  edit_account: 'Sửa thông tin tài khoản',
  password_reset_requested: 'Gửi liên kết đặt lại mật khẩu',
  password_reset_unavailable: 'Đặt lại mật khẩu (chưa có kênh gửi)',
  password_reset_completed: 'Người dùng đã đặt lại mật khẩu',
  credit_unlock: 'Mở khóa lịch đặt (Credit)',
  credit_correction: 'Hoàn tác điểm Credit',
  suspend_shop: 'Tạm ngưng quán',
  reopen_shop: 'Mở lại quán',
  edit_shop: 'Sửa thông tin quán'
};

const btn = 'px-3 py-1.5 rounded-lg text-xs font-bold border disabled:opacity-40';
const input = 'px-3 py-2 rounded-xl border border-gray-300 text-sm';

function PrivacyNote() {
  return <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-center gap-2"><Eye size={14} /> Việc xem dữ liệu cá nhân trên trang này được ghi lại trong nhật ký quản trị.</p>;
}

function Pager({ data, page, setPage }: { data: any; page: number; setPage: (f: (p: number) => number) => void }) {
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-end gap-2 text-sm">
      <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="p-2 rounded-lg border bg-white disabled:opacity-40" aria-label="Trang trước"><ChevronLeft size={16} /></button>
      <span>Trang {page}/{pages}</span>
      <button disabled={page >= pages} onClick={() => setPage(p => p + 1)} className="p-2 rounded-lg border bg-white disabled:opacity-40" aria-label="Trang sau"><ChevronRight size={16} /></button>
    </div>
  );
}

/** Runs an action after confirmation; `needReason` asks for one and refuses an empty answer. */
async function act(label: string, run: (reason: string) => Promise<unknown>, needReason: boolean, done: () => void) {
  const reason = window.prompt(`${label}\n\nLý do${needReason ? ' (bắt buộc)' : ' (không bắt buộc)'}:`);
  if (reason === null) return;
  if (needReason && !reason.trim()) return window.alert('Phải nhập lý do.');
  try {
    await run(reason.trim());
    done();
  } catch (e: any) {
    window.alert(e?.message || 'Thao tác thất bại');
  }
}

// ==================== users ====================
export function UsersView({ openId, onOpen }: { openId?: string | null; onOpen?: (id: string | null) => void }) {
  const [selected, setSelected] = useState<string | null>(openId || null);
  const open = (id: string | null) => { setSelected(id); onOpen?.(id); };
  if (selected) return <UserDetail id={selected} onBack={() => open(null)} />;
  return <UserList onOpen={open} />;
}

function UserList({ onOpen }: { onOpen: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [type, setType] = useState('customer');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      http.get<any>(`/admin/users?type=${type}&status=${status}&page=${page}&q=${encodeURIComponent(q)}`).then(setData).catch(() => setData({ items: [], total: 0, page_size: 25 }));
    }, 250);
    return () => clearTimeout(t);
  }, [q, type, status, page]);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-black">Người dùng</h1>
      <div className="flex flex-wrap gap-2">
        <input className={`${input} flex-1 min-w-56`} placeholder="Tìm theo tên, số điện thoại hoặc email" value={q} onChange={e => { setQ(e.target.value); setPage(1); }} aria-label="Tìm người dùng" />
        <select className={input} value={type} onChange={e => { setType(e.target.value); setPage(1); }} aria-label="Loại tài khoản">
          <option value="customer">Khách hàng</option><option value="shop">Tài khoản quán</option>
        </select>
        <select className={input} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }} aria-label="Trạng thái">
          <option value="">Mọi trạng thái</option><option value="active">Đang hoạt động</option><option value="disabled">Bị khóa</option>
        </select>
      </div>
      <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
        {!data ? <div className="p-8 text-center"><Loader2 className="animate-spin inline" /></div> : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-500"><tr><th className="px-4 py-2">Tên</th><th>Trạng thái</th><th>Ngày tạo</th></tr></thead>
            <tbody>
              {data.items.map((u: any) => (
                <tr key={u.id} className="border-t border-gray-100 hover:bg-gray-50 cursor-pointer" onClick={() => onOpen(u.id)}>
                  <td className="px-4 py-2"><button className="font-semibold text-left hover:underline" onClick={() => onOpen(u.id)}>{u.name}</button></td>
                  <td>{u.disabled ? <span className="text-rose-700 font-bold text-xs">Bị khóa</span> : <span className="text-emerald-700 text-xs">Hoạt động</span>}{u.suspected && <span className="ml-1 text-rose-700 font-bold text-xs">· Nghi ngờ phá hoại</span>}</td>
                  <td className="text-xs">{fmtTime(u.created_at)}</td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={3} className="p-8 text-center text-gray-500">Không có kết quả.</td></tr>}
            </tbody>
          </table>
        )}
      </div>
      <Pager data={data} page={page} setPage={setPage} />
    </div>
  );
}

function UserDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [d, setD] = useState<any>(null);
  const [me, setMe] = useState<any>(null);
  const load = useCallback(() => { http.get<any>(`/admin/users/${id}`).then(setD).catch(e => window.alert(e?.message)); }, [id]);
  useEffect(() => { load(); http.get<any>('/auth/me').then(r => setMe(r.user)).catch(() => {}); }, [load]);
  if (!d) return <div className="p-8 text-center"><Loader2 className="animate-spin inline" /></div>;
  const u = d.user;
  const superAdmin = me?.roles?.includes('super_admin');
  const edit = async () => {
    const name = window.prompt('Tên', u.name); if (name === null) return;
    const phone = window.prompt('Số điện thoại', u.phone); if (phone === null) return;
    const email = window.prompt('Email', u.email); if (email === null) return;
    await act('Lưu thay đổi thông tin', reason => http.request(`/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify({ name, phone, email, reason }) }), false, load);
  };
  const correct = async (bookingId: string) => {
    const codes = Object.keys(CREDIT_REASONS);
    const pick = window.prompt(`Hoàn tác điểm của đơn ${bookingId}. Chọn lý do (gõ số):\n${codes.map((c, i) => `${i + 1}. ${CREDIT_REASONS[c]}`).join('\n')}`);
    const code = codes[Number(pick) - 1];
    if (!code) return;
    const description = code === 'OTHER' ? window.prompt('Mô tả (bắt buộc)') || '' : '';
    if (code === 'OTHER' && !description.trim()) return window.alert('Chọn KHÁC thì phải ghi mô tả.');
    if (!window.confirm(`Hoàn tác điểm bị trừ của đơn ${bookingId} với lý do "${CREDIT_REASONS[code]}"?`)) return;
    try {
      await http.post(`/admin/users/${id}/credit-correction`, { booking_id: bookingId, reason_code: code, description });
      load();
    } catch (e: any) { window.alert(e?.message); }
  };
  return (
    <div className="space-y-4">
      <button onClick={onBack} className="text-sm flex items-center gap-1 text-gray-600"><ArrowLeft size={16} /> Danh sách</button>
      <PrivacyNote />
      <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2">
        <h1 className="text-xl font-black">{u.name} <span className="text-xs font-normal text-gray-500">({u.account_type === 'shop' ? 'tài khoản quán' : 'khách hàng'})</span></h1>
        <p className="text-sm">SĐT: {u.phone} · Email: {u.email || '—'}</p>
        {/* i18n-exempt-start: the admin tool is Vietnamese-only (MOBLER support staff) */}
        {u.suspected && <p className="text-sm text-rose-700 font-bold">Nghi ngờ phá hoại: hủy từ 2 lần trở lên trong 5 ngày đầu sau khi tạo tài khoản.</p>}
        {/* i18n-exempt-end */}
        <p className="text-sm">Trạng thái: {u.disabled ? <span className="text-rose-700 font-bold">Bị khóa — “{u.disabled.reason}” ({fmtTime(u.disabled.at)})</span> : <span className="text-emerald-700">Đang hoạt động</span>}</p>
        <div className="flex flex-wrap gap-2 pt-2">
          {u.disabled
            ? <button className={`${btn} border-emerald-300 text-emerald-700`} onClick={() => act('Mở khóa tài khoản', r => http.post(`/admin/users/${id}/enable`, { reason: r }), false, load)}>Mở khóa</button>
            : <button className={`${btn} border-rose-300 text-rose-700`} onClick={() => act('Khóa tài khoản', r => http.post(`/admin/users/${id}/disable`, { reason: r }), true, load)}>Khóa tài khoản</button>}
          <button className={btn} onClick={edit}>Sửa thông tin</button>
          <button className={btn} onClick={() => act('Gửi liên kết đặt lại mật khẩu (dùng 1 lần, hạn 30 phút) tới người dùng', r => http.post(`/admin/users/${id}/password-reset`, { reason: r }), false, () => window.alert('Đã gửi liên kết tới người dùng.'))}>Đặt lại mật khẩu</button>
        </div>
      </div>

      {u.account_type === 'customer' && (
        <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2">
          <h2 className="font-black">Credit Score</h2>
          {!d.credit ? <p className="text-sm text-gray-500">Chưa có dữ liệu.</p> : (
            <>
              <p className="text-sm">Điểm hiện tại: <strong>{d.credit.score}</strong>{d.credit.locked_until && <> · <span className="text-rose-700 font-bold">Khóa đặt bàn tới {fmtTime(d.credit.locked_until)}</span></>}</p>
              {d.credit.locked_until && <button className={`${btn} border-rose-300 text-rose-700`} onClick={() => act('Mở khóa lịch đặt (điểm giữ nguyên)', r => http.post(`/admin/users/${id}/credit-unlock`, { reason: r }), true, load)}>Mở khóa lịch đặt</button>}
              <table className="w-full text-xs mt-2">
                <thead className="text-left text-gray-500"><tr><th>Thời điểm</th><th>Sự kiện</th><th>Đơn</th><th>Thay đổi</th></tr></thead>
                <tbody>{[...d.credit.events].reverse().map((e: any, i: number) => <tr key={i} className="border-t border-gray-100"><td className="py-1">{fmtTime(e.at)}</td><td>{e.kind}</td><td className="font-mono">{e.booking_id || '—'}</td><td className={e.delta < 0 ? 'text-rose-700' : 'text-emerald-700'}>{e.delta > 0 ? '+' : ''}{e.delta}</td></tr>)}</tbody>
              </table>
            </>
          )}
        </div>
      )}

      {u.account_type === 'customer' && (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
          <h2 className="font-black p-5 pb-2">Lịch sử đặt bàn <span className="text-xs font-normal text-gray-500">(chỉ đọc)</span></h2>
          <table className="w-full text-sm min-w-[640px]">
            <thead className="bg-gray-50 text-left text-xs text-gray-500"><tr><th className="px-4 py-2">Ngày giờ</th><th>Quán</th><th>Trạng thái</th><th>Điểm</th><th></th></tr></thead>
            <tbody>
              {d.bookings.map((b: any) => (
                <tr key={b.id} className="border-t border-gray-100 align-top">
                  <td className="px-4 py-2 whitespace-nowrap">{b.date} {b.time}<div className="font-mono text-[11px] text-gray-400">{b.id}</div></td>
                  <td>{b.shop_name}</td>
                  <td><StatusHistory b={b} /></td>
                  <td className={b.credit_delta < 0 ? 'text-rose-700' : b.credit_delta > 0 ? 'text-emerald-700' : 'text-gray-400'}>{b.credit_delta > 0 ? '+' : ''}{b.credit_delta || '0'}</td>
                  <td className="pr-4">{superAdmin && b.credit_delta < 0 && <button className={btn} onClick={() => correct(b.id)}>Hoàn tác điểm</button>}</td>
                </tr>
              ))}
              {d.bookings.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-gray-500">Chưa có đơn.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      <AuditFor targetId={id} />
    </div>
  );
}

function StatusHistory({ b }: { b: any }) {
  return (
    <details>
      <summary className="cursor-pointer font-semibold">{b.status}</summary>
      <ol className="text-[11px] text-gray-600 mt-1 space-y-0.5">
        {(b.status_history || []).map((h: any, i: number) => <li key={i}>{fmtTime(h.at)} · {h.status} · {h.by}{h.note ? ` · “${h.note}”` : ''}</li>)}
      </ol>
    </details>
  );
}

// ==================== shops ====================
export function ShopsView({ onOpenUser }: { onOpenUser: (id: string) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  if (selected) return <ShopDetail id={selected} onBack={() => setSelected(null)} onOpenUser={onOpenUser} />;
  return <ShopList onOpen={setSelected} />;
}

function ShopList({ onOpen }: { onOpen: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      http.get<any>(`/admin/shops?status=${status}&page=${page}&q=${encodeURIComponent(q)}`).then(setData).catch(() => setData({ items: [], total: 0, page_size: 25 }));
    }, 250);
    return () => clearTimeout(t);
  }, [q, status, page]);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-black">Quán</h1>
      <div className="flex flex-wrap gap-2">
        <input className={`${input} flex-1 min-w-56`} placeholder="Tìm theo tên hoặc địa chỉ" value={q} onChange={e => { setQ(e.target.value); setPage(1); }} aria-label="Tìm quán" />
        <select className={input} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }} aria-label="Trạng thái">
          <option value="">Mọi trạng thái</option><option value="active">Đang hoạt động</option><option value="suspended">Tạm ngưng</option>
        </select>
      </div>
      <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
        {!data ? <div className="p-8 text-center"><Loader2 className="animate-spin inline" /></div> : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs text-gray-500"><tr><th className="px-4 py-2">Tên quán</th><th>Chủ quán</th><th>Trạng thái</th></tr></thead>
            <tbody>
              {data.items.map((s: any) => (
                <tr key={s.id} className="border-t border-gray-100 hover:bg-gray-50 cursor-pointer" onClick={() => onOpen(s.id)}>
                  <td className="px-4 py-2"><button className="font-semibold text-left hover:underline" onClick={() => onOpen(s.id)}>{s.name}</button><div className="text-xs text-gray-500">{s.address}</div></td>
                  <td>{s.owner_name || '—'}</td>
                  <td>{s.suspended ? <span className="text-rose-700 font-bold text-xs">Tạm ngưng</span> : s.is_partner ? <span className="text-emerald-700 text-xs">Hoạt động</span> : <span className="text-gray-500 text-xs">Không nhận đặt bàn</span>}</td>
                </tr>
              ))}
              {data.items.length === 0 && <tr><td colSpan={3} className="p-8 text-center text-gray-500">Không có kết quả.</td></tr>}
            </tbody>
          </table>
        )}
      </div>
      <Pager data={data} page={page} setPage={setPage} />
    </div>
  );
}

function ShopDetail({ id, onBack, onOpenUser }: { id: string; onBack: () => void; onOpenUser: (id: string) => void }) {
  const [d, setD] = useState<any>(null);
  const [date, setDate] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [bookings, setBookings] = useState<any>(null);
  const load = useCallback(() => { http.get<any>(`/admin/shops/${id}`).then(setD).catch(e => window.alert(e?.message)); }, [id]);
  useEffect(load, [load]);
  useEffect(() => {
    http.get<any>(`/admin/shops/${id}/bookings?date=${date}&status=${status}&page=${page}`).then(setBookings).catch(() => {});
  }, [id, date, status, page]);
  if (!d) return <div className="p-8 text-center"><Loader2 className="animate-spin inline" /></div>;
  const s = d.shop;
  const edit = async () => {
    const name = window.prompt('Tên quán', s.name); if (name === null) return;
    const address = window.prompt('Địa chỉ', s.address); if (address === null) return;
    const phoneNumber = window.prompt('Số điện thoại quán', s.phoneNumber); if (phoneNumber === null) return;
    await act('Lưu thay đổi thông tin quán', reason => http.request(`/admin/shops/${id}`, { method: 'PATCH', body: JSON.stringify({ name, address, phoneNumber, reason }) }), false, load);
  };
  return (
    <div className="space-y-4">
      <button onClick={onBack} className="text-sm flex items-center gap-1 text-gray-600"><ArrowLeft size={16} /> Danh sách</button>
      <PrivacyNote />
      <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-2">
        <h1 className="text-xl font-black">{s.name}</h1>
        <p className="text-sm">{s.address} · SĐT quán: {s.phoneNumber || '—'}</p>
        <p className="text-sm">Trạng thái: {s.suspended ? <span className="text-rose-700 font-bold">Tạm ngưng — “{s.suspended.reason}” ({fmtTime(s.suspended.at)})</span> : <span className="text-emerald-700">Đang hoạt động</span>}</p>
        {d.owner && <p className="text-sm">Chủ quán: <button className="font-semibold hover:underline" onClick={() => onOpenUser(d.owner.id)}>{d.owner.name}</button>{d.owner.disabled && <span className="text-rose-700 font-bold"> (tài khoản bị khóa)</span>}</p>}
        {/* TODO(admin): chưa có bước duyệt / từ chối quán mới — quán mở ngay khi đăng ký. */}
        <div className="flex flex-wrap gap-2 pt-2">
          {s.suspended
            ? <button className={`${btn} border-emerald-300 text-emerald-700`} onClick={() => act('Mở lại quán', r => http.post(`/admin/shops/${id}/reopen`, { reason: r }), false, load)}>Mở lại quán</button>
            : <button className={`${btn} border-rose-300 text-rose-700`} onClick={() => act('Tạm ngưng quán (khách không đặt bàn được)', r => http.post(`/admin/shops/${id}/suspend`, { reason: r }), true, load)}>Tạm ngưng quán</button>}
          <button className={btn} onClick={edit}>Sửa thông tin</button>
        </div>
      </div>
      <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
        <div className="p-5 pb-2 flex flex-wrap items-center gap-2">
          <h2 className="font-black flex-1">Lịch sử đặt bàn <span className="text-xs font-normal text-gray-500">(chỉ đọc)</span></h2>
          <input type="date" className={input} value={date} onChange={e => { setDate(e.target.value); setPage(1); }} aria-label="Ngày" />
          <select className={input} value={status} onChange={e => { setStatus(e.target.value); setPage(1); }} aria-label="Trạng thái đơn">
            <option value="">Mọi trạng thái</option>{BOOKING_STATUSES.map(x => <option key={x} value={x}>{x}</option>)}
          </select>
        </div>
        <table className="w-full text-sm min-w-[640px]">
          <thead className="bg-gray-50 text-left text-xs text-gray-500"><tr><th className="px-4 py-2">Ngày giờ</th><th>Khách</th><th>Bàn</th><th>Trạng thái</th></tr></thead>
          <tbody>
            {(bookings?.items || []).map((b: any) => (
              <tr key={b.id} className="border-t border-gray-100 align-top">
                <td className="px-4 py-2 whitespace-nowrap">{b.date} {b.time}<div className="font-mono text-[11px] text-gray-400">{b.id}</div></td>
                <td><button className="hover:underline" onClick={() => onOpenUser(b.user_id)}>{b.user_name}</button> · {b.guests} khách</td>
                <td>{b.table_id || '—'}</td>
                <td><StatusHistory b={b} /></td>
              </tr>
            ))}
            {bookings && bookings.items.length === 0 && <tr><td colSpan={4} className="p-6 text-center text-gray-500">Không có đơn.</td></tr>}
          </tbody>
        </table>
      </div>
      <Pager data={bookings} page={page} setPage={setPage} />
      <AuditFor targetId={id} />
    </div>
  );
}

// ==================== audit ====================
function AuditTable({ items }: { items: any[] }) {
  return (
    <table className="w-full text-sm min-w-[760px]">
      <thead className="bg-gray-50 text-left text-xs text-gray-500"><tr><th className="px-4 py-2">Thời điểm</th><th>Người thực hiện</th><th>Thao tác</th><th>Đối tượng</th><th>Lý do</th><th>Trước → sau</th></tr></thead>
      <tbody>
        {items.map(e => (
          <tr key={e.id} className="border-t border-gray-100 align-top">
            <td className="px-4 py-2 text-xs whitespace-nowrap">{fmtTime(e.at)}</td>
            <td className="font-semibold">{e.admin_name || e.admin_id}</td>
            <td>{ACTION_LABEL[e.action] || e.action}</td>
            <td className="font-mono text-xs">{e.target_type}:{e.target_id}</td>
            <td className="text-xs">{e.reason || '—'}</td>
            <td className="text-xs text-gray-600 pr-4">{e.before || e.after ? `${JSON.stringify(e.before || {})} → ${JSON.stringify(e.after || {})}` : '—'}</td>
          </tr>
        ))}
        {items.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-gray-500">Chưa có thao tác nào.</td></tr>}
      </tbody>
    </table>
  );
}

function AuditFor({ targetId }: { targetId: string }) {
  const [items, setItems] = useState<any[] | null>(null);
  useEffect(() => { http.get<any>(`/admin/audit?target_id=${targetId}&page_size=50`).then(r => setItems(r.items)).catch(() => setItems([])); }, [targetId]);
  return (
    <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
      <h2 className="font-black p-5 pb-2">Nhật ký quản trị của đối tượng này</h2>
      {items ? <AuditTable items={items} /> : <div className="p-6 text-center"><Loader2 className="animate-spin inline" /></div>}
    </div>
  );
}

export function AdminLogView() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<any>(null);
  useEffect(() => { http.get<any>(`/admin/audit?page=${page}`).then(setData).catch(() => {}); }, [page]);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-black">Nhật ký quản trị</h1>
        <p className="text-sm text-gray-500 mt-1">Mọi thao tác của admin với tài khoản khách và quán. Chỉ thêm, không sửa, không xóa.</p>
      </div>
      <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto">
        {data ? <AuditTable items={data.items} /> : <div className="p-8 text-center"><Loader2 className="animate-spin inline" /></div>}
      </div>
      <Pager data={data} page={page} setPage={setPage} />
    </div>
  );
}
