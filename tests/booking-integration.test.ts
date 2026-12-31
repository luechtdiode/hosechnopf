import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { Store } from '../src/db/repository.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

const tmpRoot = path.join(process.cwd(), '.test-tmp');
const cleanupDirs: string[] = [];

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeStore() {
  return new Store(openDatabase(':memory:'));
}

function accountBalance(s: Store, accountId: number): number {
  return s.getAccountBalances().find((a) => a.id === accountId)!.balanceCents;
}

function lineByAccountAndSide(e: { lines: Array<{ accountId: number; side: string; amountCents: number }> }, accountId: number, side: 'debit' | 'credit'): number {
  return e.lines.filter((l) => l.accountId === accountId && l.side === side).reduce((sum, l) => sum + l.amountCents, 0);
}

describe('automatische doppelte Buchhaltung', () => {
  it('books sales to chosen payment account, credit & commission and stornos them on undoSale', () => {
    const s = makeStore();
    const cfg = s.getBookingAccounts();
    const pc = s.createAccount({ name: 'PC', accountClass: 'aktiv' });
    const c = s.createCustomer({ customerNumber: 1, lastName: 'Muster', firstName: 'Anna', address: '', phone: '', commissionPct: 30 });
    const [i1, i2] = s.createItems(c.id, 2, { productType: 'Hose', description: '', size: '38', priceCents: 1003, commissionPct: 30, receivedAt: '2026-03-01' });

    s.markSold(i1.id, '2026-03-10');
    s.markSold(i2.id, '2026-03-10', pc.id);

    const entries = s.listJournalEntries({ from: '2026-03-10', to: '2026-03-10' });
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.sourceType === 'sale' && e.debitTotalCents === e.creditTotalCents)).toBe(true);

    // Kasse: nur i1 (1003), PC: nur i2 (1003)
    expect(accountBalance(s, cfg.cashAccountId)).toBe(1003);
    expect(accountBalance(s, pc.id)).toBe(1003);
    // Kundenkreditoren Habensaldo = 2 * 702 = 1404 -> balanceCents = -1404
    expect(accountBalance(s, cfg.customerCreditAccountId)).toBe(-1404);
    expect(s.getOpenCustomerCreditCents()).toBe(1404);
    expect(-accountBalance(s, cfg.customerCreditAccountId)).toBe(s.getOpenCustomerCreditCents());

    // undoSale erzeugt Storno-Gegenbuchung
    s.undoSale(i1.id);
    const afterUndo = s.listJournalEntries();
    expect(afterUndo[0].sourceType).toBe('storno');
    expect(afterUndo[0].stornoOfId).not.toBeNull();
    expect(accountBalance(s, cfg.cashAccountId)).toBe(0);
    expect(accountBalance(s, pc.id)).toBe(1003);
    expect(-accountBalance(s, cfg.customerCreditAccountId)).toBe(s.getOpenCustomerCreditCents());
    expect(s.getOpenCustomerCreditCents()).toBe(702);
  });

  it('books payout with CHF 0.05 rounding via Kommission in both directions', () => {
    const s = makeStore();
    const cfg = s.getBookingAccounts();
    const c = s.createCustomer({ customerNumber: 1, lastName: 'Muster', firstName: '', address: '', phone: '', commissionPct: 30 });

    // Fall A: exact 702 -> paid 700 (Minderauszahlung -> Haben Kommission 2)
    const [a] = s.createItems(c.id, 1, { productType: 'Bluse', description: '', size: '', priceCents: 1003, commissionPct: 30, receivedAt: null });
    s.markSold(a.id, '2026-03-01');
    const pa = s.createPayout(c.id, [a.id], '2026-03-05');
    expect(pa.payout.amountExactCents).toBe(702);
    expect(pa.payout.amountPaidCents).toBe(700);

    const payoutEntriesA = s.listJournalEntries().filter((e) => e.sourceType === 'payout');
    expect(payoutEntriesA).toHaveLength(1);
    const ea = payoutEntriesA[0];
    expect(lineByAccountAndSide(ea, cfg.customerCreditAccountId, 'debit')).toBe(702);
    expect(lineByAccountAndSide(ea, cfg.cashAccountId, 'credit')).toBe(700);
    expect(lineByAccountAndSide(ea, cfg.commissionAccountId, 'credit')).toBe(2);
    expect(ea.debitTotalCents).toBe(ea.creditTotalCents);
    expect(s.getOpenCustomerCreditCents()).toBe(0);
    expect(accountBalance(s, cfg.customerCreditAccountId)).toBe(0);

    // Fall B: exact 703 -> paid 705 (Mehrauszahlung -> Soll Kommission 2), via PC ausgezahlt
    const pc = s.createAccount({ name: 'PC', accountClass: 'aktiv' });
    const [b] = s.createItems(c.id, 1, { productType: 'Rock', description: '', size: '', priceCents: 1004, commissionPct: 30, receivedAt: null });
    s.markSold(b.id, '2026-03-02', pc.id);
    const pb = s.createPayout(c.id, [b.id], '2026-03-06', undefined, pc.id);
    expect(pb.payout.amountExactCents).toBe(703);
    expect(pb.payout.amountPaidCents).toBe(705);

    const eb = s.listJournalEntries().filter((e) => e.sourceType === 'payout')[0];
    expect(lineByAccountAndSide(eb, cfg.customerCreditAccountId, 'debit')).toBe(703);
    expect(lineByAccountAndSide(eb, pc.id, 'credit')).toBe(705);
    expect(lineByAccountAndSide(eb, cfg.commissionAccountId, 'debit')).toBe(2);
    expect(eb.debitTotalCents).toBe(eb.creditTotalCents);
    expect(accountBalance(s, cfg.customerCreditAccountId)).toBe(0);
    expect(s.getOpenCustomerCreditCents()).toBe(0);

    // undoPayout storniert den Auszahlungsbeleg und stellt Kundenguthaben wieder her
    s.undoPayout(pb.payout.id);
    expect(accountBalance(s, pc.id)).toBe(1004); // nur Verkauf (Soll PC 1004), Auszahlung storniert
    expect(accountBalance(s, cfg.customerCreditAccountId)).toBe(-703);
    expect(s.getOpenCustomerCreditCents()).toBe(703);
  });

  it('books opening entry idempotently and keeps Kundenkreditoren invariant for legacy stock', () => {
    const s = makeStore();
    const cfg = s.getBookingAccounts();
    const c = s.createCustomer({ customerNumber: 1, lastName: 'Alt', firstName: '', address: '', phone: '', commissionPct: 30 });
    const [i1, i2] = s.createItems(c.id, 2, { productType: 'Kleid', description: '', size: '', priceCents: 1003, commissionPct: 30, receivedAt: '2001-01-01' });

    // Simuliert Altdatenbestand wie aus dem MDB-Import: sold_at gesetzt ohne Verkaufs-Journalbeleg
    s['db'].prepare(`UPDATE items SET sold_at='2001-02-01' WHERE id IN (?,?)`).run(i1.id, i2.id);
    const openSum = 702 + 702;
    expect(s.getOpenCustomerCreditCents()).toBe(openSum);

    const st = s.getOpeningStatus();
    expect(st.existingEntryId).toBeNull();
    expect(st.amountCents).toBe(openSum);

    const opening = s.createOpeningEntry('2002-01-01');
    expect(opening.sourceType).toBe('opening');
    expect(opening.debitTotalCents).toBe(openSum);
    expect(accountBalance(s, cfg.customerCreditAccountId)).toBe(-openSum);

    // Idempotent: zweiter Aufruf gibt denselben Beleg zurück
    const again = s.createOpeningEntry('2002-01-02');
    expect(again.id).toBe(opening.id);
    expect(s.listJournalEntries().filter((e) => e.sourceType === 'opening')).toHaveLength(1);

    // Verkauf rückgängig an Altbestand ohne Original-Journalbeleg -> Ausgleich über Eröffnungsbilanz
    s.undoSale(i1.id);
    expect(s.getOpenCustomerCreditCents()).toBe(702);
    expect(-accountBalance(s, cfg.customerCreditAccountId)).toBe(s.getOpenCustomerCreditCents());
  });

  it('reports cash balance and daily cash movement separately from gross sales', () => {
    const s = makeStore();
    const cfg = s.getBookingAccounts();
    const c = s.createCustomer({ customerNumber: 1, lastName: 'A', firstName: '', address: '', phone: '', commissionPct: 30 });
    const [i1, i2] = s.createItems(c.id, 2, { productType: 'X', description: '', size: '', priceCents: 1000, commissionPct: 30, receivedAt: null });
    s.markSold(i1.id, '2026-05-01');
    s.markSold(i2.id, '2026-05-01', s.createAccount({ name: 'Bank PC', accountClass: 'aktiv' }).id);
    s.createPayout(c.id, [i1.id], '2026-05-01');

    const r = s.reportOverview('2026-05-01');
    expect(r.dailyIncomeCents).toBe(2000);
    expect(r.cashBalanceCents).toBe(1000 - 700);
    expect(r.dailyCashMovementCents).toBe(1000 - 700);
    expect(r.cashBalanceCents + accountBalance(s, s.listAccounts().find((a) => a.name === 'Bank PC')!.id)).toBe(2000 - 700);
    expect(cfg.cashAccountId).toBe(s.getBookingAccounts().cashAccountId);
  });
});

describe('schema migration v0 -> v1', () => {
  it('migrates legacy single-row journal_entries into lines and keeps it across reopens', () => {
    fs.mkdirSync(tmpRoot, { recursive: true });
    const dir = fs.mkdtempSync(path.join(tmpRoot, 'mig-'));
    cleanupDirs.push(dir);
    const file = path.join(dir, 'legacy.sqlite');

    const raw = new DatabaseSync(file);
    raw.exec(`
      CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL, account_type TEXT NOT NULL, parent_id INTEGER, opening_balance_cents INTEGER NOT NULL DEFAULT 0);
      INSERT INTO accounts (id,name,account_type,parent_id) VALUES
        (2,'Bilanz','Bilanzkonto',NULL),(3,'Kasse','Bilanzkonto',2),(4,'PC','Bilanzkonto',2),(5,'Kreditoren','Bilanzkonto',2),
        (6,'Erfolgsrechnung','Erfolgskonto',NULL),(7,'Kleider','Erfolgskonto',6),(8,'Privat','Erfolgskonto',6);
      CREATE TABLE payouts (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, paid_at TEXT NOT NULL, total_sale_cents INTEGER NOT NULL, amount_exact_cents INTEGER NOT NULL, amount_paid_cents INTEGER NOT NULL, rounding_delta_cents INTEGER NOT NULL, item_count INTEGER NOT NULL, note TEXT);
      CREATE TABLE journal_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, entry_date TEXT, text TEXT, debit_account_id INTEGER, credit_account_id INTEGER, amount_cents INTEGER NOT NULL, created_at TEXT);
      INSERT INTO journal_entries (id,entry_date,text,debit_account_id,credit_account_id,amount_cents,created_at) VALUES (1,'2001-10-12','Kleid verkauft',7,3,5000,'2026-01-01T00:00:00.000Z');
    `);
    raw.close();

    const db = openDatabase(file);
    const s = new Store(db);
    const accounts = s.listAccounts();
    expect(accounts).toHaveLength(12); // 7 MDB + 5 neu (Kundenkreditoren, Kommission, Eröffnungsbilanz, Abschreibungen, Gewinnvortrag)
    expect(accounts.find((a) => a.name === 'Bilanz')?.isGroup).toBe(true);
    expect(accounts.find((a) => a.name === 'Kleider')?.accountClass).toBe('ertrag');
    expect(accounts.find((a) => a.name === 'Privat')?.accountClass).toBe('aufwand');

    const entries = s.listJournalEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].legacyId).toBe(1);
    expect(entries[0].sourceType).toBe('mdb_import');
    expect(entries[0].entryDate).toBe('2001-10-12');
    expect(entries[0].debitTotalCents).toBe(5000);
    expect(lineByAccountAndSide(entries[0], 7, 'debit')).toBe(5000);
    expect(lineByAccountAndSide(entries[0], 3, 'credit')).toBe(5000);

    const manual = s.createJournalEntry({
      entryDate: '2026-02-01', text: 'Manuelle Nachmigration',
      lines: [
        { accountId: s.getBookingAccounts().cashAccountId, side: 'debit', amountCents: 1234 },
        { accountId: s.getBookingAccounts().customerCreditAccountId, side: 'credit', amountCents: 1234 }
      ]
    });
    db.close();

    const db2 = openDatabase(file);
    const s2 = new Store(db2);
    expect(s2.listJournalEntries()).toHaveLength(2);
    expect(s2.getJournalEntry(manual.id)?.text).toBe('Manuelle Nachmigration');
    expect(s2.listAccounts()).toHaveLength(12);
    expect(s2.getBookingAccounts().writeOffAccountId).toBeGreaterThan(0);
    db2.close();
  });
});
