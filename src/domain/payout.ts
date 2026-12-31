import { customerShareCents, roundChf05Cents } from './money.js';

export interface PayoutLine {
  itemId: number;
  priceCents: number;
  commissionPct: number;
}

export interface PayoutComputation {
  itemCount: number;
  totalSaleCents: number;
  amountExactCents: number;
  amountPaidCents: number;
  roundingDeltaCents: number;
  lines: Array<PayoutLine & { shareCents: number }>;
}

export function computePayout(lines: PayoutLine[]): PayoutComputation {
  if (lines.length === 0) throw new Error('payout requires at least one item');
  const computed = lines.map((l) => ({ ...l, shareCents: customerShareCents(l.priceCents, l.commissionPct) }));
  const totalSaleCents = computed.reduce((s, l) => s + l.priceCents, 0);
  const amountExactCents = computed.reduce((s, l) => s + l.shareCents, 0);
  const amountPaidCents = roundChf05Cents(amountExactCents);
  return {
    itemCount: computed.length,
    totalSaleCents,
    amountExactCents,
    amountPaidCents,
    roundingDeltaCents: amountPaidCents - amountExactCents,
    lines: computed
  };
}
