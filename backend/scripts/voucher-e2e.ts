/**
 * Shop-issued voucher end-to-end check.   npm run test:voucher
 *
 * Pins down: minimum order, percent cap, start/end dates, audience targeting (my-vouchers
 * suggests by segment, /vouchers/validate deliberately does not gate by it), anonymous
 * validation of a shop's public voucher, duplicate codes and the 200-voucher limit.
 * Personal reward vouchers refusing anonymous callers is covered in test:achievements.
 */
import { check, newCustomer, newShop, run } from './lib/e2e';

const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

await run(3988, async call => {
  const a = await newShop(call, 'Quán Voucher');
  const b = await newShop(call, 'Quán Khác');
  const c = await newCustomer(call, 'Khách Voucher');
  const url = `/merchant/shops/${a.shopId}/vouchers`;
  const validate = (code: string, order_value: number, token?: string) =>
    call('POST', '/vouchers/validate', { code, shop_id: a.shopId, order_value }, token);

  console.log('\nWho may write vouchers');
  const one = { items: [{ code: 'X', title: 'X' }] };
  check('anonymous → 401', (await call('PUT', url, one)).status === 401);
  check('customer → 403', (await call('PUT', url, one, c.token)).status === 403);
  check('another shop → 403', (await call('PUT', url, one, b.token)).status === 403);

  console.log('\nLimits and duplicates');
  const notArray = await call('PUT', url, { items: {} }, a.token);
  check('items not an array → 400 VOUCHER_ITEMS_INVALID', notArray.status === 400 && notArray.data.code === 'VOUCHER_ITEMS_INVALID');
  const tooMany = await call('PUT', url, { items: Array.from({ length: 201 }, (_, i) => ({ code: `C${i}`, title: 'T' })) }, a.token);
  check('201 vouchers → 400 VOUCHER_TOO_MANY', tooMany.status === 400 && tooMany.data.code === 'VOUCHER_TOO_MANY', tooMany.data);
  const dup = await call('PUT', url, { items: [{ code: 'dup-1', title: 'A' }, { code: 'DUP-1', title: 'B' }, { code: '', title: 'no code' }] }, a.token);
  check('duplicate code (case-insensitive) and codeless voucher dropped', dup.data.items?.length === 1 && dup.data.items[0].title === 'A', dup.data);
  check('code normalised to upper case', dup.data.items?.[0]?.code === 'DUP-1');

  const saved = await call('PUT', url, { items: [
    { code: 'MIN50', title: 'Giảm 10k từ 50k', discountType: 'fixed', discountValue: 10000, minOrderValue: 50000 },
    { code: 'PCT', title: 'Giảm 50% tối đa 20k', discountType: 'percent', discountValue: 50, maxDiscountAmount: 20000 },
    { code: 'LATER', title: 'Chưa tới hạn', discountValue: 5000, startDate: day(2), endDate: day(10) },
    { code: 'OVER', title: 'Đã hết hạn', discountValue: 5000, startDate: day(-10), endDate: day(-1) },
    { code: 'NOW', title: 'Đang chạy', discountValue: 5000, startDate: day(0), endDate: day(0) },
    { code: 'PAUSED', title: 'Tạm dừng', discountValue: 5000, status: 'paused' },
    { code: 'VIP', title: 'Chỉ VIP', discountValue: 7000, applyToAllCustomers: false, targetAudiences: ['vip_members'] },
    { code: 'NEWBIE', title: 'Khách mới', discountValue: 3000, applyToAllCustomers: false, targetAudiences: ['new_customers'] },
    { code: 'EVERYONE', title: 'Mọi người', discountValue: 1000, applyToAllCustomers: true, targetAudiences: ['vip_members'] },
    { code: 'ONCE', title: 'Một lượt', discountValue: 4000, usageLimit: 1, usedCount: 1, perCustomerLimit: 1 }
  ] }, a.token);
  check('vouchers saved', saved.status === 200 && saved.data.items.length === 10, saved.data);

  console.log('\nminOrderValue');
  const below = await validate('MIN50', 49999);
  check('order below minimum → 400', below.status === 400, below.data);
  const at = await validate('MIN50', 50000);
  check('order at minimum → 200 with the fixed discount', at.status === 200 && at.data.calculatedDiscount === 10000, at.data);

  console.log('\nmaxDiscountAmount');
  check('50% of 30k = 15k (under the cap)', (await validate('PCT', 30000)).data.calculatedDiscount === 15000);
  check('50% of 100k capped at 20k', (await validate('PCT', 100000)).data.calculatedDiscount === 20000);

  console.log('\nstartDate / endDate / status');
  check('not started yet → 404', (await validate('LATER', 100000)).status === 404);
  check('already ended → 404', (await validate('OVER', 100000)).status === 404);
  check('start = end = today → usable', (await validate('NOW', 100000)).status === 200);
  check('paused → 404', (await validate('PAUSED', 100000)).status === 404);
  check('lower-case code still matches', (await validate('now', 100000)).status === 200);
  check('code of another shop does not apply here', (await call('POST', '/vouchers/validate', { code: 'NOW', shop_id: b.shopId, order_value: 100000 })).status === 404);

  console.log('\nAnonymous validation (deliberate)');
  check('a shop\'s public voucher validates without login', (await validate('MIN50', 60000)).status === 200);

  console.log('\ntargetAudiences: suggest, never gate');
  const mine = await call('GET', `/shops/${a.shopId}/my-vouchers?order_value=100000`, undefined, c.token);
  const offered = (mine.data.vouchers || []).map((v: any) => v.code);
  check('first-time guest is in new_customers', mine.data.segment === 'new_customers', mine.data);
  check('NEWBIE suggested to a new customer', offered.includes('NEWBIE'), offered);
  check('VIP not suggested to a new customer', !offered.includes('VIP'), offered);
  check('untargeted voucher suggested to everyone', offered.includes('MIN50'), offered);
  const vipNew = await validate('VIP', 100000, c.token);
  check('VIP code is refused for a new customer (owner 15/12/2026)', vipNew.status === 404 && vipNew.data?.code === 'VOUCHER_NOT_FOR_YOU', vipNew);
  check('my-vouchers needs login', (await call('GET', `/shops/${a.shopId}/my-vouchers`)).status === 401);
  check('my-vouchers is customer-only', (await call('GET', `/shops/${a.shopId}/my-vouchers`, undefined, a.token)).status === 403);
  check('applyToAllCustomers:true wins over a stale audience list', offered.includes('EVERYONE'), offered);

  console.log('\nusageLimit / perCustomerLimit');
  check('usageLimit reached (1/1) → 404', (await validate('ONCE', 100000)).status === 404);
  await call('PUT', `/merchant/shops/${a.shopId}/menu`, { items: [{ id: 'x', name: 'X', price: 50000, stock: 99 }, { id: 'y', name: 'Y', price: 10000, stock: 99 }] }, a.token);
  const order = (code: string, item = 'x', who = c.token) => call('POST', '/orders', { shop_id: a.shopId, voucher_code: code, items: [{ id: item, quantity: 1 }] }, who);
  const o1 = await order('NOW');
  check('order with a voucher gets the discount', o1.data.order?.discount === 5000 && o1.data.order?.voucher_code === 'NOW', o1.data);
  const stale = (await call('GET', url, undefined, a.token)).data.items;
  check('using a voucher increments usedCount', stale.find((v: any) => v.code === 'NOW')?.usedCount === 1);
  // perCustomerLimit defaults to 1: the same customer cannot use NOW again.
  // RWD-27 (owner 14/12/2026): refused with the reason and the full total, so the app can ask before booking.
  { const r = await order('NOW'); check('perCustomerLimit reached → 2nd order refused: VOUCHER_ALREADY_USED', r.status === 409 && r.data.code === 'VOUCHER_ALREADY_USED' && r.data.detail?.total > 0, r.data); }
  check('perCustomerLimit reached → validate 404 for that customer', (await validate('NOW', 100000, c.token)).status === 404);
  const c2 = await newCustomer(call, 'Khách Hai');
  check('another customer can still use it', (await order('NOW', 'x', c2.token)).data.order?.discount === 5000);
  await call('PUT', url, { items: stale.map((v: any) => ({ ...v, usedCount: 0 })) }, a.token);
  check('re-saving a stale list does not roll usedCount back', (await call('GET', url, undefined, a.token)).data.items.find((v: any) => v.code === 'NOW')?.usedCount === 2);
  { const r = await order('MIN50', 'y'); check('POST /orders respects minOrderValue: refused, VOUCHER_MIN_ORDER', r.status === 409 && r.data.code === 'VOUCHER_MIN_ORDER', r.data); }
  check('POST /orders code match is case-insensitive', (await order('pct', 'y')).data.order?.discount === 5000);
});
