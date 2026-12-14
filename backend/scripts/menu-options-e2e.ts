/**
 * B1.2: paid extras on menu items (F05) and hand-priced lines at the till (F07).
 *   npm run test:menu-options
 * Pins down: a shop with no groups sells as before; the server prices extras from the menu and
 * refuses picks outside a group's min–max, unknown or repeated; only a manager (or the owner)
 * may price a line by hand, and that is written to audit_logs.
 */
import { Ctx, setCurrent, startServer, stopServer, call, rawCall, makeShop, makeCustomer, audits, db, tick } from './lib/scenarioHarness';
import { pickAddons, sanitizeAddonGroups } from '../../shared/menuAddons';

let passed = 0, failed = 0;
const check = (name: string, ok: unknown, extra?: unknown) => {
  if (ok) { passed++; console.log(`  ✓ ${name}`); } else { failed++; console.log(`  ✗ ${name}`, extra ?? ''); }
};

console.log('\n[kiểm tra nhóm món thêm (không cần máy chủ)]');
const g = sanitizeAddonGroups([
  { id: 'top', name: 'Topping', min: 0, max: 2, options: [{ id: 'pearl', name: 'Trân châu', price: 5000 }, { id: 'cheese', name: 'Kem cheese', price: 8000 }, { id: 'jelly', name: 'Thạch', price: 4000 }] },
  { id: 'milk', name: 'Loại sữa', min: 1, max: 1, options: [{ id: 'cow', name: 'Sữa bò', price: 0 }, { id: 'oat', name: 'Sữa yến mạch', price: 10000 }] },
  { name: '', options: [{ name: 'x', price: 1 }] },
  { name: 'Rỗng', options: [] },
  { id: 'dup', name: 'Trùng id', options: [{ id: 'pearl', name: 'Trùng', price: -50 }] }
]);
check('bỏ nhóm không tên / không lựa chọn', g.length === 3 && g.every(x => x.name && x.options.length));
check('id lựa chọn trùng được đổi, giá âm thành 0', g[2].options[0].id !== 'pearl' && g[2].options[0].price === 0, g[2]);
check('không chọn gì ở nhóm bắt buộc → từ chối', pickAddons(g, []) === null);
check('chọn đủ: sữa yến mạch + 2 topping → cộng 23.000', pickAddons(g, ['oat', 'pearl', 'cheese'])?.extra === 23000);
check('quá tối đa (3 topping) → từ chối', pickAddons(g, ['cow', 'pearl', 'cheese', 'jelly']) === null);
check('chọn 2 loại sữa (tối đa 1) → từ chối', pickAddons(g, ['cow', 'oat']) === null);
check('lựa chọn lạ → từ chối', pickAddons(g, ['cow', 'gold']) === null);
check('chọn trùng → từ chối', pickAddons(g, ['cow', 'pearl', 'pearl']) === null);
check('món không có nhóm, không chọn gì → hợp lệ, 0đ', pickAddons(undefined, undefined)?.extra === 0);
check('món không có nhóm mà gửi lựa chọn → từ chối', pickAddons([], ['pearl']) === null);
check('min lớn hơn max được kéo về max', sanitizeAddonGroups([{ name: 'A', min: 5, max: 1, options: [{ name: 'a' }, { name: 'b' }] }])[0].min === 1);

await startServer(3997);
const x = new Ctx(true);
setCurrent(x);
tick(x, '10:00');
const s = await makeShop(x, 'Món thêm');
const menu = [
  { id: 'milktea', name: 'Trà sữa', price: 40000, isAvailable: true, allowSizeCustomization: true,
    sizeOptions: [{ sizeCode: 'M', name: 'Vừa', price: 40000 }, { sizeCode: 'L', name: 'Lớn', price: 50000 }],
    addonGroups: [
      { id: 'top', name: 'Topping', min: 0, max: 2, options: [{ id: 'pearl', name: 'Trân châu', price: 5000 }, { id: 'cheese', name: 'Kem cheese', price: 8000 }] },
      { id: 'milk', name: 'Loại sữa', min: 1, max: 1, options: [{ id: 'cow', name: 'Sữa bò', price: 0 }, { id: 'oat', name: 'Sữa yến mạch', price: 10000 }] }
    ] },
  { id: 'cake', name: 'Bánh', price: 25000, isAvailable: true },
  { id: 'open', name: 'Món theo thời giá', price: 0, isAvailable: true }
];
const saved = await rawCall('PUT', `/merchant/shops/${s.id}/menu`, { items: menu }, s.T);
check('quán lưu được thực đơn có nhóm món thêm', saved.status === 200 && db.getShopCollection(s.id, 'menu').find((m: any) => m.id === 'milktea')?.addonGroups?.length === 2, saved.data);
const pub = (await rawCall('GET', `/shops/${s.id}/menu`)).data.items as any[];
check('khách thấy nhóm món thêm; món không có nhóm thì rỗng', pub.find(m => m.id === 'milktea')?.addonGroups?.[0]?.options?.length === 2 && pub.find(m => m.id === 'cake')?.addonGroups?.length === 0);

console.log('\n[thu ngân bán món có món thêm]');
const pos = (items: any[], as = s.C) => call('POST', `/merchant/shops/${s.id}/pos-orders`, { items }, s.T, as);
const ok = await pos([{ product_id: 'milktea', size: 'L', quantity: 2, addons: ['pearl', 'cheese', 'oat'] }, { product_id: 'cake', quantity: 1 }]);
const line = ok.data.order?.items?.[0];
check('size L + trân châu + kem cheese + sữa yến mạch = 73.000 / ly', ok.status === 201 && line?.price === 73000, ok.data);
check('tổng đơn tính ở máy chủ: 2×73.000 + 25.000', ok.data.order?.total === 171000);
check('tên dòng ghi đủ món thêm (bếp và hoá đơn thấy)', line?.name === 'Trà sữa (Lớn) + Trân châu + Kem cheese + Sữa yến mạch', line?.name);
check('dòng lưu món thêm kèm giá lúc bán', line?.selected_options?.addons?.length === 3 && line.selected_options.addons[2].price === 10000);
check('thiếu nhóm bắt buộc (loại sữa) → ADDONS_INVALID', (await pos([{ product_id: 'milktea', quantity: 1, addons: ['pearl'] }])).data.code === 'ADDONS_INVALID');
check('3 topping (tối đa 2) → ADDONS_INVALID', (await pos([{ product_id: 'milktea', quantity: 1, addons: ['cow', 'pearl', 'cheese', 'pearl'] }])).data.code === 'ADDONS_INVALID');
check('món thêm của món khác → ADDONS_INVALID', (await pos([{ product_id: 'cake', quantity: 1, addons: ['pearl'] }])).data.code === 'ADDONS_INVALID');
check('món không có nhóm bán như cũ', (await pos([{ product_id: 'cake', quantity: 2 }])).data.order?.total === 50000);
const sent = await pos([{ product_id: 'milktea', quantity: 1, addons: ['cow'], price: 1 }]);
check('giá khách/máy gửi lên bị bỏ qua (40.000)', sent.data.order?.total === 40000, sent.data.order);

console.log('\n[khách tự gọi món có món thêm]');
const u = await makeCustomer(x);
const mine = await call('POST', '/orders', { shop_id: s.id, items: [{ id: 'milktea', quantity: 1, selected_options: { size: 'M' }, addons: ['cow', 'pearl'] }], payment_method: 'cash' }, u.T);
check('khách gọi: size M + trân châu = 45.000', mine.status === 201 && mine.data.order?.total === 45000, mine.data);
check('khách gọi thiếu nhóm bắt buộc → ADDONS_INVALID', (await call('POST', '/orders', { shop_id: s.id, items: [{ id: 'milktea', quantity: 1 }] }, u.T)).data.code === 'ADDONS_INVALID');

console.log('\n[F07: đổi giá tay — quản lý trở lên, ghi nhật ký]');
const priced = (as: Record<string, string> | undefined, price: unknown) => call('POST', `/merchant/shops/${s.id}/pos-orders`, { items: [{ product_id: 'open', quantity: 1, price_override: price }] }, s.T, as);
check('thu ngân đổi giá → 403', (await priced(s.C, 120000)).status === 403);
check('phục vụ đổi giá → 403', (await priced(s.W, 120000)).status === 403);
check('giá âm → PRICE_INVALID', (await priced(s.M, -1)).data.code === 'PRICE_INVALID');
check('giá không phải số → PRICE_INVALID', (await priced(s.M, 'abc')).data.code === 'PRICE_INVALID');
const before = audits(s).length;
const mgr = await priced(s.M, 120000);
const ml = mgr.data.order?.items?.[0];
check('quản lý nhập giá món theo thời giá: 120.000', mgr.status === 201 && ml?.price === 120000 && ml?.list_price === 0 && mgr.data.order?.total === 120000, mgr.data);
const log = audits(s).slice(before).find((e: any) => e.action === 'order.price_override');
check('nhật ký ghi giá cũ, giá mới, người đổi', log && log.before.lines[0].price === 0 && log.after.lines[0].price === 120000 && log.staff_name === 'M', log);
const owner = await priced(undefined, 0);
check('chủ quán giảm về 0 (tặng) được', owner.status === 201 && owner.data.order?.total === 0);
const disc = await call('POST', `/merchant/shops/${s.id}/pos-orders`, { items: [{ product_id: 'milktea', size: 'L', quantity: 1, addons: ['cow'], price_override: 25000 }] }, s.T, s.M);
check('quản lý giảm 50% ly trà sữa L: giá gốc 50.000 ghi lại', disc.data.order?.items?.[0]?.price === 25000 && disc.data.order?.items?.[0]?.list_price === 50000, disc.data.order);
check('dòng không đổi giá không có list_price, không ghi nhật ký thừa', !ok.data.order.items.some((i: any) => 'list_price' in i) &&
  audits(s).filter((e: any) => e.action === 'order.price_override').length === 3);

setCurrent(null);
for (const r of x.reasons) check(`không lỗi khi chạy: ${r}`, false);
for (const [k, v] of x.broken) check(`bất biến ${k}`, false, v);
stopServer();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
