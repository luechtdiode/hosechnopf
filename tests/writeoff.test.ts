import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { Store } from '../src/db/repository.js';
import { importAccessCsv } from '../src/import/importAccess.js';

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

function expectCreditInvariant(s: Store) {
  const ccId = s.getBookingAccounts().customerCreditAccountId;
  const cc = s.getAccountBalances().find((a) => a.id === ccId)!;
  expect(Math.abs(-cc.balanceCents - s.getOpenCustomerCreditCents())).toBe(0);
}

describe('Abschreibung offener Kundenguthaben', () => {
  it('lists open credits grouped by customer with exact shares and totals', () => {
    const s = makeStore();
    const c1 = s.createCustomer({ customerNumber: 1, lastName: 'Müller', firstName: 'Anna', address: '', phone: '', commissionPct: 30 });
    const c2 = s.createCustomer({ customerNumber: 2, lastName: 'Brunner', firstName: 'Beat', address: '', phone: '', commissionPct: 20 });
    const [i1, i2] = s.createItems(c1.id, 1, { productType: 'Hose', description: '', size: '38', priceCents: 3000, commissionPct: 30, receivedAt: null });
    void i2;
    const items1 = s.createItems(c1.id, 1, { productType: 'Rock', description: 'rot', size: '40', priceCents: 4015, commissionPct: 30, receivedAt: null });
    const items2 = s.createItems(c2.id, 1, { productType: 'Jacke', description: '', size: 'L', priceCents: 10000, commissionPct: 20, receivedAt: null });
    s.markSold(i1.id, '2026-01-05');
    s.markSold(items1[0].id, '2026-01-06');
    s.markSold(items2[0].id, '2026-01-07');

    const groups = s.listOpenCustomerCredits();
    expect(groups).toHaveLength(2);
    expect(groups[0].customerName).toBe('Brunner Beat');
    expect(groups[1].customerName).toBe('Müller Anna');
    const g1 = groups.find((g) => g.customerId === c1.id)!;
    expect(g1.itemCount).toBe(2);
    expect(g1.totalShareCents).toBe(2100 + 2811); // 4015 * 0.7 = 2810.5 -> 2811
    expect(g1.items.find((it) => it.itemId === items1[0].id)!.customerShareCents).toBe(2811);
    expect(groups.reduce((sum, g) => sum + g.totalShareCents, 0)).toBe(s.getOpenCustomerCreditCents());
    expectCreditInvariant(s);
  });

  it('writes off selected items in the journal, blocks payout and restores via storno', () => {
    const s = makeStore();
    const cfg = s.getBookingAccounts();
    const c = s.createCustomer({ customerNumber: 5, lastName: 'Test', firstName: 'Tina', address: '', phone: '', commissionPct: 30 });
    const items = s.createItems(c.id, 2, { productType: 'Kleid', description: '', size: '', priceCents: 5005, commissionPct: 30, receivedAt: null });
    items.forEach((it, idx) => s.markSold(it.id, `2026-02-0${idx + 1}`));

    const res = s.writeOffOpenCredits({ itemIds: [items[0].id] }, '2026-02-10');
    expect(res.totalShareCents).toBe(3504);
    expect(res.customerIds).toEqual([c.id]);
    expect(res.journalEntry?.sourceType).toBe('writeoff');
    expect(res.journalEntry?.entryDate).toBe('2026-02-10');
    expect(res.journalEntry?.lines).toEqual([
      expect.objectContaining({ accountId: cfg.customerCreditAccountId, side: 'debit', amountCents: 3504 }),
      expect.objectContaining({ accountId: cfg.writeOffAccountId, side: 'credit', amountCents: 3504 })
    ]);

    expect(s.listOpenCustomerCredits()[0].items.map((it) => it.itemId)).toEqual([items[1].id]);
    expect(s.getOpenCustomerCreditCents()).toBe(3504);
    expect(s.listItems(c.id, 'sold').map((it) => it.id)).toEqual([items[1].id]);
    expect(s.listItems(c.id, 'settled').map((it) => it.id)).toEqual([items[0].id]);
    expect(() => s.createPayout(c.id, [items[0].id])).toThrow(/written off/);
    expect(() => s.undoSale(items[0].id)).toThrow(/written off/);
    expect(() => s.updateItem(items[0].id, { priceCents: 100 })).toThrow(/written off/);
    expectCreditInvariant(s);

    // Storno des Abschreibungsbelegs macht auch die Artikel-Abschreibung rückgängig
    const storno = s.stornoJournalEntry(res.journalEntry!.id, '2026-02-11');
    expect(storno.stornoOfId).toBe(res.journalEntry!.id);
    expect(s.listOpenCustomerCredits()[0].itemCount).toBe(2);
    expect(s.listItems(c.id, 'sold')).toHaveLength(2);
    expect(s.getOpenCustomerCreditCents()).toBe(7008);
    expectCreditInvariant(s);

    // UndoSale danach funktioniert wieder normal
    s.undoSale(items[0].id);
    expectCreditInvariant(s);
  });

  it('writes off per custom target account or all at once atomically', () => {
    const s = makeStore();
    const cfg = s.getBookingAccounts();
    const custom = s.createAccount({ name: 'Ertrag Verzicht', accountClass: 'ertrag' });
    const c1 = s.createCustomer({ customerNumber: 1, lastName: 'A', firstName: '', address: '', phone: '', commissionPct: 30 });
    const c2 = s.createCustomer({ customerNumber: 2, lastName: 'B', firstName: '', address: '', phone: '', commissionPct: 30 });
    const [a] = s.createItems(c1.id, 1, { productType: 'X', description: '', size: '', priceCents: 2000, commissionPct: 30, receivedAt: null });
    const [b] = s.createItems(c2.id, 1, { productType: 'Y', description: '', size: '', priceCents: 3000, commissionPct: 30, receivedAt: null });
    s.markSold(a.id);
    s.markSold(b.id);

    const single = s.writeOffOpenCredits({ itemIds: [a.id] }, '2026-03-01', custom.id, 'Kunde verzichtet');
    expect(single.journalEntry?.text).toBe('Kunde verzichtet');
    expect(single.journalEntry?.lines.some((l) => l.accountId === custom.id && l.side === 'credit')).toBe(true);

    // Ungültiges Konto (Gruppenkonto) lässt Transaktion unverändert abbrechen
    const grp = s.createAccount({ name: 'Gruppe Test', accountClass: 'ertrag', isGroup: true });
    expect(() => s.writeOffOpenCredits({ itemIds: [b.id] }, '2026-03-02', grp.id)).toThrow(/group account/);
    expect(() => s.writeOffOpenCredits({ itemIds: [b.id] }, '2026-03-02', cfg.customerCreditAccountId)).toThrow(/must differ/);
    expect(s.listOpenCustomerCredits()).toHaveLength(1);

    const rest = s.writeOffOpenCredits({ all: true }, '2026-03-03');
    expect(rest.itemIds).toEqual([b.id]);
    expect(s.getOpenCustomerCreditCents()).toBe(0);
    expect(s.listOpenCustomerCredits()).toHaveLength(0);
    expectCreditInvariant(s);
    expect(() => s.writeOffOpenCredits({ all: true })).toThrow(/no open customer credits/);
    expect(() => s.writeOffOpenCredits({ itemIds: [] })).toThrow(/select at least one/);
  });

  it('protects written off items from MDB re-import', () => {
    const s = makeStore();
    const db = (s as unknown as { db: Parameters<typeof importAccessCsv>[0] }).db;
    const dir = path.join(tmpRoot, `writeoff-import-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    fs.mkdirSync(dir, { recursive: true });
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.writeFileSync(path.join(dir, 'Kunden.csv'), 'ID1,ID,Vorname,Name,Adresse,Telefon,Komission\n10,1,"Max","Muster","Weg 1","",30');
    fs.writeFileSync(path.join(dir, 'Artikel.csv'), [
      'ID,Artikel,Beschreib,Grösse,Preis,Abgabedatum,KundeID,Verkauft,Verkaufsdatum,Komission,Abgerechnet',
      '101,"Hemd","","L",30.0000,"01/06/01 00:00:00",10,1,"01/10/01 00:00:00",30,'
    ].join('\n'));

    importAccessCsv(db, { customers: path.join(dir, 'Kunden.csv'), items: path.join(dir, 'Artikel.csv') });
    s.writeOffOpenCredits({ all: true }, '2002-01-01');
    importAccessCsv(db, { customers: path.join(dir, 'Kunden.csv'), items: path.join(dir, 'Artikel.csv') });
    expect(s.getOpenCustomerCreditCents()).toBe(0);
    expect(s.listOpenCustomerCredits()).toHaveLength(0);
  });

  it('migrates a v1 database to v2 keeping journal lines, custom config and adding writeOff account', () => {
    fs.mkdirSync(tmpRoot, { recursive: true });
    const file = path.join(tmpRoot, `mig-v1-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);
    cleanups.push(() => {
      for (const suffix of ['', '-wal', '-shm']) fs.rmSync(file + suffix, { force: true });
    });
    const raw = new DatabaseSync(file);
    raw.exec(`
      CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '', account_type TEXT NOT NULL DEFAULT '', account_class TEXT NOT NULL DEFAULT 'aktiv' CHECK (account_class IN ('aktiv','passiv','aufwand','ertrag')), is_group INTEGER NOT NULL DEFAULT 0, parent_id INTEGER REFERENCES accounts(id), opening_balance_cents INTEGER NOT NULL DEFAULT 0);
      INSERT INTO accounts (id, name, account_type, account_class, is_group) VALUES (3, 'Kasse', 'Bilanzkonto', 'aktiv', 0), (20, 'Kundenkreditoren', 'Bilanzkonto', 'passiv', 0);
      CREATE TABLE items (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, product_type TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', size TEXT NOT NULL DEFAULT '', price_cents INTEGER NOT NULL DEFAULT 0, commission_pct REAL NOT NULL DEFAULT 30, received_at TEXT, sold_at TEXT, settled_payout_id INTEGER, created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '');
      INSERT INTO items (id, customer_id, price_cents, commission_pct, sold_at, created_at, updated_at) VALUES (50, 1, 10000, 30, '2025-01-01', '2025-01-01', '2025-01-01');
      CREATE TABLE journal_entries (id INTEGER PRIMARY KEY AUTOINCREMENT, entry_date TEXT NOT NULL, text TEXT NOT NULL, source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual','sale','payout','opening','storno','mdb_import','adjustment')), source_id INTEGER, storno_of_id INTEGER REFERENCES journal_entries(id), legacy_id INTEGER, created_at TEXT NOT NULL);
      CREATE TABLE journal_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE, account_id INTEGER NOT NULL REFERENCES accounts(id), side TEXT NOT NULL CHECK (side IN ('debit','credit')), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0));
      INSERT INTO journal_entries (entry_date, text, source_type, created_at) VALUES ('2025-01-01', 'Altbestand', 'manual', '2025-01-01');
      INSERT INTO journal_lines (entry_id, account_id, side, amount_cents) VALUES (1, 3, 'debit', 7000), (1, 20, 'credit', 7000);
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta (key, value) VALUES ('booking_accounts', '{"cashAccountId":3,"customerCreditAccountId":20,"commissionAccountId":20,"openingBalanceAccountId":20}');
      PRAGMA user_version = 1;
    `);
    raw.close();

    const db = openDatabase(file);
    const s = new Store(db);
    const booking = s.getBookingAccounts();
    expect(booking.cashAccountId).toBe(3);
    expect(booking.customerCreditAccountId).toBe(20);
    expect(booking.writeOffAccountId).toBeGreaterThan(20);
    expect(s.getAccount(booking.writeOffAccountId)?.name).toBe('Abschreibungen');
    const entries = s.listJournalEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].lines).toHaveLength(2);
    expect((db.prepare(`SELECT COUNT(*) as n FROM pragma_foreign_key_check`).get() as { n: number }).n).toBe(0);

    const res = s.writeOffOpenCredits({ all: true }, '2026-04-01');
    expect(res.totalShareCents).toBe(7000);
    expect(s.getOpenCustomerCreditCents()).toBe(0);
    db.close();
  });
});
