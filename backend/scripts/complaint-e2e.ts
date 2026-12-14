/**
 * Booking complaints: the guest opens a conversation with MOBLER support about a booking
 * that went wrong (or is still upcoming); only support sees it; both sides write until
 * support closes it.   npm run test:complaint
 */
import {
  Ctx, setCurrent, startServer, stopServer, call, rawCall, makeShop, makeCustomer, booked, tick, bk, db
} from './lib/scenarioHarness';

let passed = 0, failed = 0;
const check = (name: string, ok: unknown, extra?: unknown) => {
  if (ok) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}`, extra ?? ''); }
};

await startServer(3999);
const x = new Ctx(true);
setCurrent(x);
const s = await makeShop(x, 'Khiếu nại');
const [u1, u2] = await Promise.all([1, 2].map(() => makeCustomer(x)));
// The seeded admin of a fresh test database; its sign-in route lives in another module, so mint its token directly.
const { generateToken } = await import('../server/auth');
const A = generateToken(db.getRawDb().users.find(u => u.account_type === 'admin')!);
const open = (id: string, body: Record<string, unknown>, c = u1) => call('POST', `/bookings/${id}/complaint`, body, c.T);

console.log('\n[khách gửi khiếu nại]');
const ns = (await booked(x, u1, s, 't3', '18:00'))!;
tick(x, '18:25');
check('chuẩn bị: lượt đặt bị ghi không đến', bk(ns).status === 'no_show');
check('thiếu lý do → COMPLAINT_REASON_REQUIRED', (await open(ns, { note: 'x' })).data.code === 'COMPLAINT_REASON_REQUIRED');
check('khách khác không khiếu nại được lượt của người khác → 404', (await open(ns, { reason: 'other' }, u2)).status === 404);
const made = await open(ns, { reason: 'no_table_on_arrival', note: 'Tôi tới 18:00 nhưng bàn có người ngồi' });
check('gửi được, kèm tin nhắn đầu', made.status === 201 && made.data.complaint.messages[0]?.text.includes('18:00') && made.data.complaint.booking_status_at_open === 'no_show', made.data);
check('mỗi lượt đặt một khiếu nại → COMPLAINT_EXISTS', (await open(ns, { reason: 'other' })).data.code === 'COMPLAINT_EXISTS');
const cid = made.data.complaint.id;

const upcoming = (await booked(x, u2, s, 't4', '21:00'))!;
check('lượt đang hẹn cũng khiếu nại được', (await open(upcoming, { reason: 'other' }, u2)).status === 201);
tick(x, '21:00');
await call('POST', '/merchant/bookings/check-in', { code: `MOBLER-BOOKING:${upcoming}` }, s.T);
const done = (await booked(x, u1, s, 't6', '21:30'))!;
tick(x, '21:30');
await call('POST', '/merchant/bookings/check-in', { code: `MOBLER-BOOKING:${done}` }, s.T);
check('lượt đã nhận bàn → COMPLAINT_NOT_ALLOWED', (await open(done, { reason: 'other' })).data.code === 'COMPLAINT_NOT_ALLOWED');

console.log('\n[chỉ tổng đài thấy]');
check('quán không đọc được khiếu nại → 403', (await rawCall('GET', '/admin/complaints', undefined, s.T)).status === 403);
check('khách không vào được trang tổng đài → 403', (await rawCall('GET', '/admin/complaints', undefined, u1.T)).status === 403);
const list = (await rawCall('GET', '/admin/complaints', undefined, A)).data;
const row = list.complaints?.find((c: any) => c.id === cid);
check('tổng đài thấy danh sách đang mở', list.open === 2 && !!row, list);
check('danh sách: tên khách + điểm tín nhiệm, KHÔNG có số điện thoại / email', row?.customer?.name && row.customer.credit_score === 100 && !('phone' in row.customer) && !('email' in row.customer), row?.customer);
const detail = (await rawCall('GET', `/admin/complaints/${cid}`, undefined, A)).data.complaint;
check('mở hội thoại: có số điện thoại, email, lịch sử lượt đặt', !!detail?.customer?.phone && 'email' in detail.customer && detail.booking?.status === 'no_show' && detail.booking.status_history.length > 0, detail);
check('mở hội thoại được ghi nhật ký quản trị', (db.getRawDb().admin_audit || []).some(e => e.action === 'view_complaint' && e.target_id === u1.id));

console.log('\n[nhắn qua lại]');
const reply = await rawCall('POST', `/admin/complaints/${cid}/messages`, { text: 'Chúng tôi đang kiểm tra với quán.' }, A);
check('tổng đài trả lời', reply.status === 200 && reply.data.complaint.messages.at(-1)?.from === 'support');
const notes = (await rawCall('GET', '/me/notifications', undefined, u1.T)).data.notifications as any[];
check('khách nhận thông báo trả lời', notes.some(n => n.event === 'complaint_reply' && n.booking_id === ns));
check('tin nhắn trống → REPLY_EMPTY', (await call('POST', `/me/complaints/${cid}/messages`, { text: '  ' }, u1.T)).data.code === 'REPLY_EMPTY');
const back = await call('POST', `/me/complaints/${cid}/messages`, { text: 'Cảm ơn, tôi có ảnh chụp bàn.' }, u1.T);
check('khách nhắn tiếp', back.status === 200 && back.data.complaint.messages.length === 3);
check('khách khác không nhắn vào được → 404', (await call('POST', `/me/complaints/${cid}/messages`, { text: 'x' }, u2.T)).status === 404);
const mineList = (await rawCall('GET', '/me/complaints', undefined, u1.T)).data.complaints as any[];
check('khách chỉ thấy khiếu nại của mình', mineList.length === 1 && mineList[0].id === cid);

console.log('\n[đóng khiếu nại]');
check('kết quả không hợp lệ → COMPLAINT_OUTCOME_INVALID', (await rawCall('POST', `/admin/complaints/${cid}/close`, { outcome: 'x' }, A)).data.code === 'COMPLAINT_OUTCOME_INVALID');
const closed = await rawCall('POST', `/admin/complaints/${cid}/close`, { outcome: 'resolved', text: 'Đã hoàn điểm cho bạn.' }, A);
check('đóng: đã xử lý, kèm lời nhắn cuối', closed.status === 200 && closed.data.complaint.status === 'resolved' && closed.data.complaint.messages.at(-1)?.text === 'Đã hoàn điểm cho bạn.');
check('nhật ký quản trị: complaint_resolved', (db.getRawDb().admin_audit || []).some(e => e.action === 'complaint_resolved' && e.target_id === u1.id));
check('khách nhận thông báo đã xử lý', ((await rawCall('GET', '/me/notifications', undefined, u1.T)).data.notifications as any[]).some(n => n.event === 'complaint_resolved'));
check('đã đóng thì không nhắn thêm → COMPLAINT_CLOSED', (await call('POST', `/me/complaints/${cid}/messages`, { text: 'còn nữa' }, u1.T)).data.code === 'COMPLAINT_CLOSED');
check('danh sách đang mở còn 1', (await rawCall('GET', '/admin/complaints', undefined, A)).data.open === 1);
check('lọc đã đóng', (await rawCall('GET', '/admin/complaints?status=closed', undefined, A)).data.complaints.some((c: any) => c.id === cid));
check('quán không nhận thông báo nào về khiếu nại', !(db.getRawDb() as any).notifications?.some((n: any) => n.user_id !== u1.id && n.user_id !== u2.id && String(n.event).startsWith('complaint')));

setCurrent(null);
for (const r of x.reasons) check(`không lỗi khi chạy: ${r}`, false);
for (const [k, v] of x.broken) check(`bất biến ${k}`, false, v);
stopServer();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
