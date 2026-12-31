import { describe, expect, it } from 'vitest';
import { buildLegacyBks, buildPayoutCsv } from '../src/domain/exportFormat.js';
import type { Customer, Item, Payout } from '../src/shared/types.js';

const customer: Customer = { id: 4, customerNumber: 33, lastName: 'Aquafredda', firstName: 'Mirella', address: 'Wiesenstrasse 15', phone: '', commissionPct: 30, createdAt: '', updatedAt: '' };
const items: Item[] = [{ id: 1, customerId: 4, productType: 'Hose', description: 'blau', size: '128', priceCents: 333, commissionPct: 30, receivedAt: '2001-01-09', soldAt: '2001-05-11', settledPayoutId: 9, createdAt: '', updatedAt: '' }];
const payout: Payout = { id: 9, customerId: 4, paidAt: '2002-01-03', totalSaleCents: 333, amountExactCents: 233, amountPaidCents: 235, roundingDeltaCents: 2, itemCount: 1, note: null };

describe('exports', () => {
  it('builds semicolon CSV with escaped values and total rows', () => {
    const csv = buildPayoutCsv(items, customer, payout);
    expect(csv).toContain('Grösse');
    expect(csv).toContain('2.33');
    expect(csv).toContain('TOTAL');
    expect(csv).toContain('2.35');
  });

  it('builds legacy BKS + TMP content without hardcoded paths', () => {
    const { bks, tmp } = buildLegacyBks(items, customer, payout);
    expect(bks).toContain('BKEmpName=Aquafredda');
    expect(bks).toContain('BK_TOTALERLÖS_OBJ=2,35');
    expect(bks).toContain('HC00.tmp');
    expect(bks).not.toContain('C:\\');
    expect(tmp.split('\r\n')).toHaveLength(3);
  });
});
