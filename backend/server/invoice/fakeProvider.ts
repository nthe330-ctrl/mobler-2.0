/**
 * E-invoice adapter (B1.7). Until the owner picks a 加值中心 (Q2), only this fake exists:
 * it numbers invoices in memory and uploads nothing. It must never run where money is real
 * (M1 gate), so building it under NODE_ENV=production throws.
 *
 * shortcut: only `issue` for now; void, allowance, fetchRanges and uploadStatus join in B1.7.
 */
export interface InvoiceProvider {
  name: string;
  issue(input: { shop_id: string; order_id: string; total: number }): Promise<{ number: string; random_code: string }>;
}

export function fakeInvoiceProvider(nodeEnv = process.env.NODE_ENV): InvoiceProvider {
  if (nodeEnv === 'production') {
    throw new Error('Fake invoice provider refused: NODE_ENV=production. No real invoices before a real provider, PostgreSQL and backups (M1).');
  }
  let next = 0;
  return {
    name: 'fake',
    async issue() {
      next += 1;
      return { number: `FK${String(next).padStart(8, '0')}`, random_code: String(next % 10000).padStart(4, '0') };
    }
  };
}
