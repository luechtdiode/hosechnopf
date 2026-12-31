/**
 * CHF cash rounding: kaufmännisch auf 0.05 (5 Rappen), half-up at 0.025.
 * All inputs/outputs are integer cents unless noted.
 */
export function roundChf05Cents(cents: number): number {
  if (!Number.isFinite(cents)) throw new Error('amount must be finite');
  // round to nearest 5 cents, half up
  return Math.round(cents / 5) * 5;
}

export function formatChf(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = (abs % 100).toString().padStart(2, '0');
  return `${sign}${whole}.${frac}`;
}

export function parseChfToCents(input: string): number {
  const s = input.trim().replace("'", '').replace(/\s/g, '').replace(',', '.');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error(`invalid CHF amount: ${input}`);
  const neg = s.startsWith('-');
  const [w, f = ''] = s.replace('-', '').split('.');
  const cents = Number(w) * 100 + Number((f + '00').slice(0, 2));
  return neg ? -cents : cents;
}

export function customerShareCents(priceCents: number, commissionPct: number): number {
  if (priceCents < 0) throw new Error('price must not be negative');
  if (commissionPct < 0 || commissionPct > 100) throw new Error('commission out of range');
  // exact cent share (customer gets 100-commission %), rounded to cent arithmetically
  return Math.round((priceCents * (100 - commissionPct)) / 100);
}
