import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { Store } from '../src/db/repository.js';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

const tmpRoot = path.join(process.cwd(), '.test-tmp');
const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function makeStore() {
  const db = openDatabase(':memory:');
  cleanups.push(() => db.close());
  return new Store(db);
}

function expectBalanced(s: Store) {
  const balances = s.getAccountBalances();
  const sum = balances.filter((a) => !a.isGroup).reduce((acc, a) => acc + a.balanceCents, 0);
  expect(sum).toBe(0);
}

describe('Bilanzabschluss auf Stichtag', () => {
  it('closes P&L accounts to Gewinnvortrag, balances the sheet and supports storno', () => {
    const s = makeStore();
    const cfg = s.getBookingAccounts();
    const gv = s.getAccount(cfg.profitCarryforwardAccountId)!;
    expect(gv.name).toBe('Gewinnvortrag');
    expect(gv.accountClass).toBe('passiv');

    const c = s.createCustomer({ customerNumber: 1, lastName: 'Kunde', firstName: 'Karl', address: '', phone: '', commissionPct: 30 });
    const items = s.createItems(c.id, 1, { productType: 'Hose', description: '', size: '', priceCents: 10000, commissionPct: 30, receivedAt: null });
    s.markSold(items[0].id, '2026-01-10');
    s.createPayout(c.id, [items[0].id], '2026-01-15');

    const status = s.getClosingStatus('2026-01-31');
    expect(status.profitCents).toBe(3000);
    expect(status.accountCount).toBe(1);
    expect(status.existingEntryId).toBeNull();
    expect(status.hasEntriesAfterCutoff).toBe(false);

    const entry = s.createClosingEntry('2026-01-31');
    expect(entry.sourceType).toBe('closing');
    expect(entry.entryDate).toBe('2026-01-31');
    expect(entry.lines).toHaveLength(2);
    expect(entry.lines.find((l) => l.accountId === cfg.profitCarryforwardAccountId)).toMatchObject({ side: 'credit', amountCents: 3000 });
    expect(entry.debitTotalCents).toBe(entry.creditTotalCents);

    const after = s.getClosingStatus('2026-01-31');
    expect(after.existingEntryId).toBe(entry.id);
    expect(s.getClosingStatus('2026-01-31').profitCents).toBe(3000);
    expect(s.createClosingEntry('2026-01-31').id).toBe(entry.id);

    const balances = s.getAccountBalances({ to: '2026-01-31' });
    expect(balances.filter((a) => a.accountClass === 'aufwand' || a.accountClass === 'ertrag').every((a) => a.balanceCents === 0)).toBe(true);
    expect(balances.find((a) => a.id === cfg.profitCarryforwardAccountId)!.balanceCents).toBe(-3000);
    expectBalanced(s);

    const storno = s.stornoJournalEntry(entry.id, '2026-02-01');
    expect(storno.sourceType).toBe('storno');
    expect(s.getClosingStatus('2026-01-31').existingEntryId).toBeNull();
    expect(s.getClosingStatus('2026-01-31').profitCents).toBe(3000);
    expect(s.getClosingStatus('2026-01-31').hasEntriesAfterCutoff).toBe(false);
    const reclosed = s.createClosingEntry('2026-01-31');
    expect(reclosed.id).not.toBe(entry.id);
    expectBalanced(s);
  });

  it('closes a loss with debit on Gewinnvortrag', () => {
    const s = makeStore();
    const cfg = s.getBookingAccounts();
    const expense = s.createAccount({ name: 'Porto', accountClass: 'aufwand', parentId: null, openingBalanceCents: 0 });
    s.createJournalEntry({
      entryDate: '2026-03-01',
      text: 'Porto bezahlt',
      lines: [
        { accountId: expense.id, side: 'debit', amountCents: 450 },
        { accountId: cfg.cashAccountId, side: 'credit', amountCents: 450 }
      ]
    });

    const status = s.getClosingStatus('2026-03-31');
    expect(status.profitCents).toBe(-450);
    const entry = s.createClosingEntry('2026-03-31');
    expect(entry.lines.find((l) => l.accountId === cfg.profitCarryforwardAccountId)).toMatchObject({ side: 'debit', amountCents: 450 });
    expectBalanced(s);
  });

  it('blocks closing when entries exist after cutoff or no P&L balances exist', () => {
    const s = makeStore();
    const cfg = s.getBookingAccounts();
    const expense = s.createAccount({ name: 'Porto', accountClass: 'aufwand', parentId: null, openingBalanceCents: 0 });
    s.createJournalEntry({
      entryDate: '2026-03-01',
      text: 'Porto bezahlt',
      lines: [
        { accountId: expense.id, side: 'debit', amountCents: 450 },
        { accountId: cfg.cashAccountId, side: 'credit', amountCents: 450 }
      ]
    });
    expect(s.getClosingStatus('2026-02-28').hasEntriesAfterCutoff).toBe(true);
    expect(() => s.createClosingEntry('2026-02-28')).toThrow(/after the cutoff/);
    const empty = makeStore();
    expect(() => empty.createClosingEntry('2026-01-31')).toThrow(/no P&L/);
  });

  it('rejects invalid dates and non-balance-sheet carryforward accounts', () => {
    const s = makeStore();
    const cfg = s.getBookingAccounts();
    const expense = s.createAccount({ name: 'Porto', accountClass: 'aufwand', parentId: null, openingBalanceCents: 0 });
    s.createJournalEntry({
      entryDate: '2026-03-01',
      text: 'Porto bezahlt',
      lines: [
        { accountId: expense.id, side: 'debit', amountCents: 450 },
        { accountId: cfg.cashAccountId, side: 'credit', amountCents: 450 }
      ]
    });
    expect(() => s.getClosingStatus('not-a-date')).toThrow(/YYYY-MM-DD/);
    expect(() => s.createClosingEntry('2026-03-31', expense.id)).toThrow(/balance sheet/);
    const group = s.createAccount({ name: 'Bilanz', accountClass: 'aktiv', parentId: null, isGroup: true });
    expect(() => s.createClosingEntry('2026-03-31', group.id)).toThrow(/group account/);
  });

  it('migrates v1 to v3 with closing source type and Gewinnvortrag account', () => {
    fs.mkdirSync(tmpRoot, { recursive: true });
    const file = path.join(tmpRoot, `closing-migration-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);
    cleanups.push(() => { try { fs.unlinkSync(file); } catch {} });
    const raw = new DatabaseSync(file);
    raw.exec(`
      CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '', account_type TEXT NOT NULL DEFAULT '', account_class TEXT NOT NULL DEFAULT 'aktiv' CHECK (account_class IN ('aktiv','passiv','aufwand','ertrag')), is_group INTEGER NOT NULL DEFAULT 0, parent_id INTEGER REFERENCES accounts(id), opening_balance_cents INTEGER NOT NULL DEFAULT 0);
      INSERT INTO accounts (id, name, account_type, account_class, is_group) VALUES (3, 'Kasse', 'Bilanzkonto', 'aktiv', 0), (20, 'Kundenkreditoren', 'Bilanzkonto', 'passiv', 0), (21, 'Kommission', 'Erfolgskonto', 'ertrag', 0);
      CREATE TABLE items (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, product_type TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', size TEXT NOT NULL DEFAULT '', price_cents INTEGER NOT NULL DEFAULT 0, commission_pct REAL NOT NULL DEFAULT 30, received_at TEXT, sold_at TEXT, settled_payout_id INTEGER, created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');
      CREATE TABLE journal_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, entry_date TEXT NOT NULL, text TEXT NOT NULL, source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual','sale','payout','opening','storno','mdb_import','adjustment')), source_id INTEGER, storno_of_id INTEGER REFERENCES journal_entries(id), legacy_id INTEGER, created_at TEXT NOT NULL);
      CREATE TABLE journal_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id), side TEXT NOT NULL CHECK (side IN ('debit','credit')), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0));
      INSERT INTO journal_entries (entry_date, text, source_type, created_at) VALUES ('2025-01-01', 'Altbestand', 'manual', '2025-01-01');
      INSERT INTO journal_lines (entry_id, account_id, side, amount_cents) VALUES (1, 21, 'debit', 7000), (1, 20, 'credit', 7000);
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta (key, value) VALUES ('booking_accounts', '{"cashAccountId":3,"customerCreditAccountId":20,"commissionAccountId":21,"openingBalanceAccountId":20}');
      PRAGMA user_version = 1;
    `);
    raw.close();

    const db = openDatabase(file);
    const s = new Store(db);
    const booking = s.getBookingAccounts();
    expect(booking.writeOffAccountId).toBeGreaterThan(21);
    expect(booking.profitCarryforwardAccountId).toBeGreaterThan(21);
    expect(s.getAccount(booking.profitCarryforwardAccountId)?.name).toBe('Gewinnvortrag');
    expect((db.prepare(`PRAGMA user_version`).get() as { user_version: number }).user_version).toBe(3);

    const entry = s.createClosingEntry('2025-01-01');
    expect(entry.sourceType).toBe('closing');
    expect((db.prepare(`SELECT COUNT(*) as n FROM pragma_foreign_key_check`).get() as { n: number }).n).toBe(0);
    expectBalanced(s);
    db.close();
  });
});
