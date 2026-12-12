/**
 * Menu end-to-end check.   npm run test:menu
 *
 * Pins down: what a guest sees (unavailable and sold-out items hidden, the lowest size price
 * shown, option lists only when the shop turned them on), the menu limits, unsafe photo
 * URLs dropped, who may write a menu, and how menu options reach an order.
 */
import { check, newCustomer, newShop, run } from './lib/e2e';

await run(3989, async call => {
  const a = await newShop(call, 'Quán Thực Đơn');
  const b = await newShop(call, 'Quán Khác');
  const c = await newCustomer(call, 'Khách Thực Đơn');
  const url = `/merchant/shops/${a.shopId}/menu`;

  console.log('\nWho may write a menu');
  const one = { items: [{ id: 'x', name: 'X', price: 1000 }] };
  check('anonymous → 401', (await call('PUT', url, one)).status === 401);
  check('customer account → 403', (await call('PUT', url, one, c.token)).status === 403);
  check('another shop → 403', (await call('PUT', url, one, b.token)).status === 403);

  console.log('\nLimits');
  const notArray = await call('PUT', url, { items: 'nope' }, a.token);
  check('items not an array → 400 MENU_ITEMS_INVALID', notArray.status === 400 && notArray.data.code === 'MENU_ITEMS_INVALID', notArray.data);
  const tooMany = await call('PUT', url, { items: Array.from({ length: 301 }, (_, i) => ({ id: `m${i}`, name: `Món ${i}`, price: 1 })) }, a.token);
  check('301 items → 400 MENU_TOO_MANY', tooMany.status === 400 && tooMany.data.code === 'MENU_TOO_MANY', tooMany.data);
  check('300 items accepted', (await call('PUT', url, { items: Array.from({ length: 300 }, (_, i) => ({ id: `m${i}`, name: `Món ${i}`, price: 1 })) }, a.token)).status === 200);

  console.log('\nSanitising');
  const saved = await call('PUT', url, { items: [
    { id: 'on', name: 'Còn hàng', price: 30000, stock: 10, isAvailable: true, image: 'https://img.example/a.jpg' },
    { id: 'off', name: 'Tạm tắt', price: 30000, stock: 10, isAvailable: false },
    { id: 'sold', name: 'Hết hàng', price: 30000, stock: 0, isAvailable: true },
    { id: 'xss', name: 'Ảnh độc', price: 20000, stock: 5, image: 'javascript:alert(1)' },
    { id: 'size', name: 'Trà size', price: 99000, stock: 10, allowSizeCustomization: true, sizeOptions: [
      { sizeCode: 'L', name: 'Lớn', price: 45000 }, { sizeCode: 'S', name: 'Nhỏ', price: 25000 }, { sizeCode: 'M', name: 'Vừa', price: 35000 }
    ], allowSugarCustomization: false, sugarOptions: ['70% (Chuẩn)'], allowIceCustomization: true, iceOptions: ['Ít đá (30%)'] },
    { id: 'on', name: 'Trùng id', price: 1 },
    { id: 'nostock', name: 'Không ghi tồn kho', price: 1 },
    { id: 'noname', name: '   ', price: 1 }
  ] }, a.token);
  check('menu saved', saved.status === 200, saved.data);
  const items = saved.data.items as any[];
  check('duplicate id and nameless item dropped', items.length === 6 && items.find(i => i.id === 'on')?.name === 'Còn hàng', items.map(i => i.id));
  check('javascript: image emptied', items.find(i => i.id === 'xss')?.image === '');
  check('https image kept', items.find(i => i.id === 'on')?.image === 'https://img.example/a.jpg');
  const own = await call('GET', url, undefined, a.token);
  check('shop still sees every item it saved', own.data.items?.length === 6);

  console.log('\nWhat a guest sees');
  const pub = (await call('GET', `/shops/${a.shopId}/menu`)).data.items as any[];
  const ids = pub.map(i => i.id);
  check('available item with stock shown', ids.includes('on'));
  check('isAvailable:false hidden', !ids.includes('off'));
  check('stock:0 hidden', !ids.includes('sold'));
  check('item with stock>0 and unsafe photo still shown', ids.includes('xss'));
  check('omitted stock means "not tracked", item shown', items.find(i => i.id === 'nostock')?.stock === undefined && ids.includes('nostock'));
  const size = pub.find(i => i.id === 'size');
  check('size item shows the lowest size price', size?.price === 25000, size);
  check('size options passed through', size?.sizeOptions?.length === 3);
  check('sugar list hidden when sugar customisation is off', Array.isArray(size?.sugarOptions) && size.sugarOptions.length === 0);
  check('ice list shown when ice customisation is on', size?.iceOptions?.[0] === 'Ít đá (30%)');
  check('unknown shop → 404', (await call('GET', '/shops/no-such-shop/menu')).status === 404);

  console.log('\nMenu options reaching an order');
  const pos = await call('POST', `/merchant/shops/${a.shopId}/pos-orders`, { items: [{ product_id: 'size', size: 'S', quantity: 2 }] }, a.token);
  check('till charges the chosen size price', pos.data.order?.total === 50000, pos.data);
  check('till records the chosen size', pos.data.order?.items?.[0]?.selected_options?.size === 'S');
  const posOff = await call('POST', `/merchant/shops/${a.shopId}/pos-orders`, { items: [{ product_id: 'off', quantity: 1 }] }, a.token);
  check('till refuses a disabled item', posOff.status === 400);

  const order = (items: unknown[]) => call('POST', '/orders', { shop_id: a.shopId, items }, c.token);
  const cheat = await order([{ id: 'on', name: 'Còn hàng', price: 1, quantity: 1 }]);
  check('customer order ignores the client price', cheat.status === 201 && cheat.data.order?.total === 30000, cheat.data);
  check('customer order refuses an item the shop turned off', (await order([{ id: 'off', quantity: 1 }])).status === 400);
  check('customer order refuses a sold-out item', (await order([{ id: 'sold', quantity: 1 }])).status === 400);
  check('customer order refuses an unknown item', (await order([{ id: 'nope', quantity: 1 }])).status === 400);
  check('customer order refuses a bad quantity', (await order([{ id: 'on', quantity: 0 }])).status === 400);
  const sized = await order([{ id: 'size', quantity: 1, selected_options: { size: 'L', sugar: '70% (Chuẩn)', ice: 'Ít đá (30%)' } }]);
  const line = sized.data.order?.items?.[0];
  check('customer order charges the chosen size', sized.data.order?.total === 45000, sized.data);
  check('ice kept (enabled, in list); sugar dropped (customisation off)', line?.selected_options?.ice === 'Ít đá (30%)' && line?.selected_options?.sugar === undefined, line);
  check('no size chosen → lowest size price', (await order([{ id: 'size', quantity: 1 }])).data.order?.total === 25000);
});
