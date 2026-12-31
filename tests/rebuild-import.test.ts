import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { Store } from '../src/db/repository.js';
import { importAccessCsv } from '../src/import/importAccess.js';

const exportDir = path.resolve('export-anonym');

describe('rebuild import (legacy sales as real journal entries)', () => {
  it('books each sold item as sale and each imported payout without MDB journal/opening/storno', () => {
    const db = openDatabase(':memory:');
    const report = importAccessCsv(db, {
      customers: path.join(exportDir, 'Kunden.csv'),
      items: path.join(exportDir, 'Artikel.csv'),
      accounts: path.join(exportDir, 'Konti.csv'),
      journal: path.join(exportDir, 'Journal.csv')
    }, { bookLegacySales: true, includeMdbJournal: false });

    expect(report.journal.imported).toBe(0);
    expect(report.items.sold).toBe(351);
    expect(report.items.settled).toBe(3);

    const s = new Store(db);
    const entries = s.listJournalEntries();
    expect(entries).toHaveLength(352);
    expect(entries.filter((e) => e.sourceType === 'sale')).toHaveLength(351);
    expect(entries.filter((e) => e.sourceType === 'payout')).toHaveLength(1);
    expect(entries.some((e) => ['opening', 'storno', 'mdb_import', 'writeoff', 'adjustment', 'closing', 'manual'].includes(e.sourceType))).toBe(false);

    const booking = s.getBookingAccounts();
    const balances = s.getAccountBalances().filter((a) => !a.isGroup);
    const sum = balances.reduce((acc, a) => acc + a.balanceCents, 0);
    const cash = balances.find((a) => a.id === booking.cashAccountId)!;
    const cc = balances.find((a) => a.id === booking.customerCreditAccountId)!;
    const commission = balances.find((a) => a.id === booking.commissionAccountId)!;
    const openCredit = s.getOpenCustomerCreditCents();

    expect(sum).toBe(0);
    expect(cash.balanceCents).toBe(210130); // 216850 - 6720
    expect(cc.balanceCents).toBe(-145075);
    expect(commission.balanceCents).toBe(-65055);
    expect(openCredit).toBe(145075);
    expect(Math.abs(-cc.balanceCents - openCredit)).toBe(0);

    db.close();
  });
});
