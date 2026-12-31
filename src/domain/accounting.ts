import { customerShareCents } from './money.js';
import type { AccountClass, JournalLineInput } from '../shared/types.js';

export const ACCOUNT_CLASSES: AccountClass[] = ['aktiv', 'passiv', 'aufwand', 'ertrag'];

export function accountTypeForClass(cls: AccountClass): 'Bilanzkonto' | 'Erfolgskonto' {
  return cls === 'aktiv' || cls === 'passiv' ? 'Bilanzkonto' : 'Erfolgskonto';
}

export function accountFamily(cls: AccountClass): 'bilanz' | 'erfolg' {
  return cls === 'aktiv' || cls === 'passiv' ? 'bilanz' : 'erfolg';
}

export function isAccountClass(value: string): value is AccountClass {
  return (ACCOUNT_CLASSES as string[]).includes(value);
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export interface JournalDraft {
  entryDate: string;
  text: string;
  lines: JournalLineInput[];
}

export function validateJournalDraft(draft: JournalDraft): void {
  if (!draft.entryDate || !isValidIsoDate(draft.entryDate)) throw new Error('entryDate must be a valid YYYY-MM-DD date');
  if (!draft.text || !draft.text.trim()) throw new Error('journal text must not be empty');
  const lines = draft.lines ?? [];
  if (lines.length < 2) throw new Error('journal entry requires at least 2 lines');
  let debit = 0;
  let credit = 0;
  const accounts = new Set<number>();
  for (const l of lines) {
    if (!Number.isInteger(l.accountId) || l.accountId <= 0) throw new Error('invalid account id in journal line');
    if (l.side !== 'debit' && l.side !== 'credit') throw new Error('invalid journal line side');
    if (!Number.isInteger(l.amountCents) || l.amountCents <= 0) throw new Error('journal line amount must be positive');
    accounts.add(l.accountId);
    if (l.side === 'debit') debit += l.amountCents;
    else credit += l.amountCents;
  }
  if (debit !== credit) throw new Error(`unbalanced journal entry: debit ${debit} != credit ${credit}`);
  if (accounts.size < 2) throw new Error('journal entry must use at least two different accounts');
}

export function buildSaleBookingLines(
  priceCents: number,
  commissionPct: number,
  paymentAccountId: number,
  customerCreditAccountId: number,
  commissionAccountId: number
): JournalLineInput[] {
  const shareCents = customerShareCents(priceCents, commissionPct);
  const commissionCents = priceCents - shareCents;
  const lines: JournalLineInput[] = [
    { accountId: paymentAccountId, side: 'debit', amountCents: priceCents },
    { accountId: customerCreditAccountId, side: 'credit', amountCents: shareCents },
    { accountId: commissionAccountId, side: 'credit', amountCents: commissionCents }
  ];
  return lines.filter((l) => l.amountCents > 0);
}

export function buildPayoutBookingLines(
  amountExactCents: number,
  amountPaidCents: number,
  customerCreditAccountId: number,
  paymentAccountId: number,
  commissionAccountId: number
): JournalLineInput[] {
  const lines: JournalLineInput[] = [
    { accountId: customerCreditAccountId, side: 'debit', amountCents: amountExactCents },
    { accountId: paymentAccountId, side: 'credit', amountCents: amountPaidCents }
  ];
  // Ausgleich über Kommission: Mehrauszahlung mindert Kommission (Soll), Minderauszahlung erhöht Kommission (Haben)
  const diff = amountExactCents - amountPaidCents;
  if (diff < 0) lines.push({ accountId: commissionAccountId, side: 'debit', amountCents: -diff });
  else if (diff > 0) lines.push({ accountId: commissionAccountId, side: 'credit', amountCents: diff });
  return lines.filter((l) => l.amountCents > 0);
}

export function invertJournalLines(lines: JournalLineInput[]): JournalLineInput[] {
  return lines.map((l) => ({ accountId: l.accountId, side: l.side === 'debit' ? 'credit' : 'debit', amountCents: l.amountCents }));
}
