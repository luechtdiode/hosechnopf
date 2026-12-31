import { describe, expect, it } from 'vitest';
import { computePayout } from '../src/domain/payout.js';

describe('computePayout', () => {
  it('sums exact shares and rounds final payout to CHF 0.05', () => {
    const r = computePayout([
      { itemId: 1, priceCents: 1000, commissionPct: 30 }, // 700
      { itemId: 2, priceCents: 333, commissionPct: 30 },  // 233.1 -> 233
    ]);
    expect(r.totalSaleCents).toBe(1333);
    expect(r.amountExactCents).toBe(933);
    expect(r.amountPaidCents).toBe(935); // rounded to 0.05
    expect(r.roundingDeltaCents).toBe(2);
    expect(r.itemCount).toBe(2);
  });

  it('handles exact 0.05 result', () => {
    const r = computePayout([{ itemId: 1, priceCents: 1000, commissionPct: 30 }]);
    expect(r.amountExactCents).toBe(700);
    expect(r.amountPaidCents).toBe(700);
    expect(r.roundingDeltaCents).toBe(0);
  });

  it('rejects empty payout', () => {
    expect(() => computePayout([])).toThrow();
  });
});
