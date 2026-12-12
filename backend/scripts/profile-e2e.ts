/**
 * Profile end-to-end check.   npm run test:profile
 *
 * Pins down: PUT /api/auth/profile (what a customer can change, what is refused, read back
 * through /auth/me), the shop editing its own shop profile but not another's, and the
 * customer-only /api/me/* pages.
 */
import { check, newCustomer, newShop, run } from './lib/e2e';

await run(3987, async call => {
  const c = await newCustomer(call, 'Khách Một');
  const other = await newCustomer(call, 'Khách Hai');
  const a = await newShop(call, 'Quán Hồ Sơ');
  const b = await newShop(call, 'Quán Khác');

  console.log('\nPUT /api/auth/profile');
  check('anonymous → 401', (await call('PUT', '/auth/profile', { name: 'X' })).status === 401);
  check('bad token → 401/403', [401, 403].includes((await call('PUT', '/auth/profile', { name: 'X' }, 'not-a-jwt')).status));
  const upd = await call('PUT', '/auth/profile', { name: '  Tên Mới  ', avatar: 'https://img.example/me.jpg', email: 'NEW@E2E.VN', title: 'Sành cà phê', location: 'Q1', notifyPromos: false }, c.token);
  check('profile updated', upd.status === 200, upd.data);
  check('response carries no password hash', !JSON.stringify(upd.data).includes('password_hash'));
  const me = (await call('GET', '/auth/me', undefined, c.token)).data.user;
  check('name trimmed and saved', me?.name === 'Tên Mới', me);
  check('avatar saved', me?.avatar === 'https://img.example/me.jpg');
  check('email lower-cased and saved', me?.email === 'new@e2e.vn');
  check('title / location / notify flags saved', me?.title === 'Sành cà phê' && me?.location === 'Q1' && me?.notifyPromos === false);
  check('can log in with the new email', (await call('POST', '/customer/auth/login', { identifier: 'new@e2e.vn', password: 'custpass' })).status === 200);

  check('malformed email → 400', (await call('PUT', '/auth/profile', { email: 'not-an-email' }, c.token)).status === 400);
  const blank = await call('PUT', '/auth/profile', { name: '   ' }, c.token);
  check('blank name ignored, old name kept', blank.status === 200 && blank.data.user?.name === 'Tên Mới');

  const ph = await call('PUT', '/auth/profile', { phone: '0905 999 999' }, c.token);
  check('phone changed (normalised)', ph.status === 200 && ph.data.user?.phone === '0905999999', ph.data);
  check('can log in with the new phone', (await call('POST', '/customer/auth/login', { identifier: '0905999999', password: 'custpass' })).status === 200);
  check('sending the current phone again is a no-op', (await call('PUT', '/auth/profile', { phone: '0905999999', name: 'Tên Mới' }, c.token)).status === 200);
  const badPhone = await call('PUT', '/auth/profile', { phone: 'abc' }, c.token);
  check('malformed phone → 400 PHONE_INVALID', badPhone.status === 400 && badPhone.data.code === 'PHONE_INVALID');
  const dupPhone = await call('PUT', '/auth/profile', { phone: other.phone }, c.token);
  check('phone of another customer → 409 PHONE_TAKEN', dupPhone.status === 409 && dupPhone.data.code === 'PHONE_TAKEN', dupPhone.data);
  const dupEmail = await call('PUT', '/auth/profile', { email: other.email.toUpperCase() }, c.token);
  check('email of another customer → 409 EMAIL_TAKEN', dupEmail.status === 409 && dupEmail.data.code === 'EMAIL_TAKEN', dupEmail.data);
  check('a shop account with that email does not block a customer', (await call('PUT', '/auth/profile', { email: 'shop03@e2e.vn' }, c.token)).status === 200);
  const xss = await call('PUT', '/auth/profile', { avatar: 'javascript:alert(1)' }, c.token);
  check('javascript: avatar → 400 AVATAR_INVALID', xss.status === 400 && xss.data.code === 'AVATAR_INVALID');
  check('SVG data: avatar refused', (await call('PUT', '/auth/profile', { avatar: 'data:image/svg+xml;base64,PHN2Zz4=' }, c.token)).status === 400);
  check('PNG data: avatar (photo picker) accepted', (await call('PUT', '/auth/profile', { avatar: 'data:image/png;base64,iVBORw0KGgo=' }, c.token)).status === 200);
  check('language saved (used for web push)', (await call('PUT', '/auth/profile', { language: 'th' }, c.token)).data.user?.language === 'th');
  check('unknown language ignored', (await call('PUT', '/auth/profile', { language: 'xx' }, c.token)).data.user?.language === 'th');
  check('shop account can save its language too', (await call('PUT', '/auth/profile', { language: 'zh-TW' }, a.token)).data.user?.language === 'zh-TW');
  const after = (await call('GET', '/auth/me', undefined, c.token)).data.user;
  check('refused requests changed nothing', after?.phone === '0905999999' && after?.email === 'shop03@e2e.vn', after);

  console.log('\nShop profile: PUT /api/merchant/shops/:id');
  const sp = await call('PUT', `/merchant/shops/${a.shopId}`, { name: 'Quán Hồ Sơ Mới', description: 'Mô tả', coverImage: 'javascript:alert(1)', images: ['https://img.example/1.jpg', 'data:x', 'https://img.example/1.jpg'] }, a.token);
  check('own shop updated', sp.status === 200, sp.data);
  const shop = (await call('GET', `/shops/${a.shopId}`)).data;
  const s = shop.shop || shop;
  check('new name visible publicly', s?.name === 'Quán Hồ Sơ Mới', s?.name);
  check('unsafe cover dropped', !String(s?.coverImage || '').startsWith('javascript:'));
  check('unsafe and repeated gallery images dropped', JSON.stringify(s?.images) === JSON.stringify(['https://img.example/1.jpg']), s?.images);
  check('bad currency → 400', (await call('PUT', `/merchant/shops/${a.shopId}`, { currency_code: 'XXX' }, a.token)).status === 400);
  check('another shop → 403', (await call('PUT', `/merchant/shops/${a.shopId}`, { name: 'Hack' }, b.token)).status === 403);
  check('customer → 403', (await call('PUT', `/merchant/shops/${a.shopId}`, { name: 'Hack' }, c.token)).status === 403);
  check('anonymous → 401', (await call('PUT', `/merchant/shops/${a.shopId}`, { name: 'Hack' })).status === 401);

  console.log('\n/api/me/* pages');
  await call('POST', `/shops/${a.shopId}/favorites`, undefined, c.token);
  const fav = await call('GET', '/me/favorites', undefined, c.token);
  check('favorites: own list has the saved shop', fav.status === 200 && fav.data.favorites?.some((f: any) => f.id === a.shopId), fav.data);
  check('favorites: another customer does not see it', (await call('GET', '/me/favorites', undefined, other.token)).data.favorites?.length === 0);
  const ach = await call('GET', '/me/achievements', undefined, c.token);
  check('achievements: list + totals for the owner', ach.status === 200 && Array.isArray(ach.data.achievements) && typeof ach.data.total === 'number', ach.data);
  const rew = await call('GET', '/me/rewards', undefined, c.token);
  check('rewards: points and vouchers for the owner', rew.status === 200 && rew.data.points === 0 && Array.isArray(rew.data.vouchers), rew.data);
  const loy = await call('GET', '/me/shop-loyalty', undefined, c.token);
  check('shop-loyalty: empty before any visit', loy.status === 200 && Array.isArray(loy.data.shops) && loy.data.shops.length === 0, loy.data);
  for (const p of ['/me/achievements', '/me/rewards', '/me/shop-loyalty', '/me/favorites']) {
    check(`${p}: anonymous → 401`, (await call('GET', p)).status === 401);
    check(`${p}: shop account → 403`, (await call('GET', p, undefined, a.token)).status === 403);
  }
});
