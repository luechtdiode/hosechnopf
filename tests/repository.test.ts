import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { Store } from '../src/db/repository.js';

function makeStore() {
  const db = openDatabase(':memory:');
  return new Store(db);
}

describe('Store', () => {
  it('creates customer and items, sells and pays out selected items atomically', () => {
    const s = makeStore();
    const c = s.createCustomer({ customerNumber: 1, lastName: 'Meier', firstName: 'Anna', address: '', phone: '', commissionPct: 30 });
    const items = s.createItems(c.id, 2, { productType: 'Hose', description: 'Jeans', size: '128', priceCents: 1000, commissionPct: 30, receivedAt: '2026-01-01' });
    expect(items).toHaveLength(2);

    s.markSold(items[0].id, '2026-01-10');
    s.markSold(items[1].id, '2026-01-10');

    const payout = s.createPayout(c.id, [items[0].id], '2026-01-11');
    expect(payout.payout.amountExactCents).toBe(700);
    expect(payout.payout.amountPaidCents).toBe(700);
    expect(payout.items).toHaveLength(1);

    const available = s.listItems(c.id, 'available');
    const sold = s.listItems(c.id, 'sold');
    const settled = s.listItems(c.id, 'settled');
    expect(available).toHaveLength(0);
    expect(sold).toHaveLength(1); // second item still sold-unsettled
    expect(settled).toHaveLength(1);
  });

  it('undoes payout and restores sold-unsettled state', () => {
    const s = makeStore();
    const c = s.createCustomer({ customerNumber: 2, lastName: 'Muster', firstName: 'Max', address: '', phone: '', commissionPct: 30 });
    const [item] = s.createItems(c.id, 1, { productType: 'Jacke', description: '', size: 'M', priceCents: 2000, commissionPct: 30, receivedAt: null });
    s.markSold(item.id, '2026-02-01');
    const payout = s.createPayout(c.id, [item.id], '2026-02-02');
    s.undoPayout(payout.payout.id);
    expect(s.listItems(c.id, 'sold')).toHaveLength(1);
    expect(s.listItems(c.id, 'settled')).toHaveLength(0);
  });

  it('blocks double settlement and cross-customer payout', () => {
    const s = makeStore();
    const c1 = s.createCustomer({ customerNumber: 1, lastName: 'A', firstName: '', address: '', phone: '', commissionPct: 30 });
    const c2 = s.createCustomer({ customerNumber: 2, lastName: 'B', firstName: '', address: '', phone: '', commissionPct: 30 });
    const [i1] = s.createItems(c1.id, 1, { productType: 'X', description: '', size: '', priceCents: 1000, commissionPct: 30, receivedAt: null });
    s.markSold(i1.id, '2026-01-01');
    s.createPayout(c1.id, [i1.id], '2026-01-02');
    expect(() => s.createPayout(c1.id, [i1.id], '2026-01-03')).toThrow(/already settled/);
    const [i2] = s.createItems(c1.id, 1, { productType: 'Y', description: '', size: '', priceCents: 1000, commissionPct: 30, receivedAt: null });
    s.markSold(i2.id, '2026-01-01');
    expect(() => s.createPayout(c2.id, [i2.id], '2026-01-02')).toThrow(/different customer/);
  });

  it('reports overview figures', () => {
    const s = makeStore();
    const c = s.createCustomer({ customerNumber: 1, lastName: 'A', firstName: '', address: '', phone: '', commissionPct: 30 });
    const [i1, i2] = s.createItems(c.id, 2, { productType: 'X', description: '', size: '', priceCents: 1000, commissionPct: 30, receivedAt: null });
    s.markSold(i1.id, '2026-05-01');
    s.markSold(i2.id, '2026-05-01');
    s.createPayout(c.id, [i1.id], '2026-05-01');
    const r = s.reportOverview('2026-05-01');
    expect(r.dailyIncomeCents).toBe(2000);
    expect(r.dailyPayoutsCents).toBe(700);
    expect(r.openCreditExactCents).toBe(700);
    expect(r.totalTurnoverCents).toBe(2000);
  });
});
