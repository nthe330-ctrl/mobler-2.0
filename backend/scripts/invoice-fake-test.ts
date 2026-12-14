/** The fake e-invoice provider runs in dev and test, never in production.   npm run test:invoice-fake */
let passed = 0, failed = 0;
const check = (name: string, ok: unknown, extra?: unknown) => { ok ? passed++ : failed++; console.log(`  ${ok ? '✓' : '✗'} ${name}`, ok ? '' : extra ?? ''); };
import { fakeInvoiceProvider } from '../server/invoice/fakeProvider';

let refused = false;
try { fakeInvoiceProvider('production'); } catch { refused = true; }
check('NODE_ENV=production → the fake refuses to start', refused);
const fake = fakeInvoiceProvider('test');
const a = await fake.issue({ shop_id: 's', order_id: 'o1', total: 100 });
const b = await fake.issue({ shop_id: 's', order_id: 'o2', total: 100 });
check('in test it issues numbers', fake.name === 'fake' && a.number === 'FK00000001' && b.number === 'FK00000002', [a, b]);
check('…never the same number twice', a.number !== b.number);
console.log(`\ninvoice-fake: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
