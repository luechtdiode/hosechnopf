import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { importAccessCsv } from '../src/import/importAccess.js';
import { Store } from '../src/db/repository.js';

const tmpRoot = path.join(process.cwd(), '.test-tmp');
const cleanupDirs: string[] = [];

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function fixtureDir() {
  fs.mkdirSync(tmpRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'import-'));
  cleanupDirs.push(dir);
  fs.writeFileSync(path.join(dir, 'Kunden.csv'), [
    'ID1,ID,Vorname,Name,Adresse,Telefon,Komission',
    '10,1,"Max","Muster","Weg 1","",30',
    '11,2,"","Ohne Adresse",,"",30'
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'Artikel.csv'), [
    'ID,Artikel,Beschreib,Grösse,Preis,Abgabedatum,KundeID,Verkauft,Verkaufsdatum,Komission,Abgerechnet',
    '100,"Hose","blau","128",20.0000,"01/05/01 00:00:00",10,0,,30,',
    '101,"Hemd","","L",30.0000,"01/06/01 00:00:00",10,1,"01/10/01 00:00:00",30,',
    '102,"Rock","","M",40.0000,"01/07/01 00:00:00",10,1,"01/08/01 00:00:00",30,"01/12/01 00:00:00"',
    '103,"Fremd","","M",10.0000,"01/07/01 00:00:00",999,0,,30,'
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'Konti.csv'), [
    'ID,Kontobezeichnung,KontoTyp,SuperKonto,Eroeffnungssaldo',
    '2,"Bilanz","Bilanzkonto",0,',
    '3,"Kasse","Bilanzkonto",2,0.0000',
    '6,"Erfolgsrechnung","Erfolgskonto",0,',
    '7,"Kleider","Erfolgskonto",6,'
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'Journal.csv'), [
    'ID,Datum,Buchungstext,Sollkonto,Habenkonto,Betrag',
    '1,"10/12/01 00:00:00","Kleid verkauft",7,3,50.0000'
  ].join('\n'));
  return dir;
}

describe('importAccessCsv', () => {
  it('imports customers, items, accounts, journal and groups settled items into payouts', () => {
    const dir = fixtureDir();
    const db = openDatabase(':memory:');
    const report = importAccessCsv(db, {
      customers: path.join(dir, 'Kunden.csv'),
      items: path.join(dir, 'Artikel.csv'),
      accounts: path.join(dir, 'Konti.csv'),
      journal: path.join(dir, 'Journal.csv')
    });
    expect(report.customers.imported).toBe(2);
    expect(report.items.imported).toBe(3);
    expect(report.items.skipped).toBe(1); // orphan customer 999
    expect(report.items.settled).toBe(1);
    expect(report.accounts.imported).toBe(4);
    expect(report.journal.imported).toBe(1);

    const store = new Store(db);
    expect(store.listAccounts().find((a) => a.id === 3)?.parentId).toBe(2);
    expect(store.getBookingAccounts().cashAccountId).toBe(3); // MDB Kasse (ID 3)
    const entries = store.listJournalEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].legacyId).toBe(1);
    expect(entries[0].sourceType).toBe('mdb_import');
    expect(entries[0].debitTotalCents).toBe(5000);
    expect(store.listItems(10, 'available')).toHaveLength(1);
    expect(store.listItems(10, 'sold')).toHaveLength(1);
    expect(store.listItems(10, 'settled')).toHaveLength(1);
    expect(store.listPayouts(10)).toHaveLength(1);
    expect(store.listPayouts(10)[0].paidAt).toBe('2001-01-12');

    // Eröffnungsbeleg für Altbestand (offenes Guthaben Artikel 101: 2100) -> Kreditoren-Invariante herstellen
    store.createOpeningEntry('2001-12-31');
    expect(Math.abs(-store.getAccountBalances().find((a) => a.id === store.getBookingAccounts().customerCreditAccountId)!.balanceCents - store.getOpenCustomerCreditCents())).toBe(0);

    // Re-Import ist idempotent und überschreibt keine manuellen Buchungen oder Abrechnungen
    const manualPayout = store.createPayout(
      10,
      store.listItems(10, 'sold').map((i) => i.id),
      '2026-01-01'
    );
    expect(Math.abs(-store.getAccountBalances().find((a) => a.id === store.getBookingAccounts().customerCreditAccountId)!.balanceCents - store.getOpenCustomerCreditCents())).toBe(0);
    store.createJournalEntry({
      entryDate: '2026-01-02', text: 'Manuell',
      lines: [
        { accountId: 3, side: 'debit', amountCents: 100 },
        { accountId: store.getBookingAccounts().commissionAccountId, side: 'credit', amountCents: 100 }
      ]
    });
    const report2 = importAccessCsv(db, {
      customers: path.join(dir, 'Kunden.csv'),
      items: path.join(dir, 'Artikel.csv'),
      accounts: path.join(dir, 'Konti.csv'),
      journal: path.join(dir, 'Journal.csv')
    });
    expect(report2.journal.imported).toBe(0); // bereits über legacy_id vorhanden
    expect(report2.journal.skipped).toBe(1);
    expect(store.listJournalEntries().filter((e) => e.sourceType === 'mdb_import')).toHaveLength(1);
    expect(store.listJournalEntries().filter((e) => e.sourceType === 'manual')).toHaveLength(1);
    expect(store.listPayouts(10)).toHaveLength(2); // 1 importierte + 1 manuelle Abrechnung

    // undoPayout der importierten Altbestands-Abrechnung erhält die Kreditoren-Invariante via Ausgleich
    const importedPayout = store.listPayouts(10).find((p) => p.id !== manualPayout.payout.id)!;
    store.undoPayout(importedPayout.id);
    expect(Math.abs(-store.getAccountBalances().find((a) => a.id === store.getBookingAccounts().customerCreditAccountId)!.balanceCents - store.getOpenCustomerCreditCents())).toBe(0);

    db.close();
  });

  it('maps unknown journal accounts to opening balance fallback instead of NULL lines', () => {
    const dir = fixtureDir();
    fs.writeFileSync(path.join(dir, 'Konti.csv'), [
      'ID,Kontobezeichnung,KontoTyp,SuperKonto,Eroeffnungssaldo',
      '2,"Bilanz","Bilanzkonto",0,',
      '3,"Kasse","Bilanzkonto",2,0.0000'
    ].join('\n'));
    const db = openDatabase(':memory:');
    const report = importAccessCsv(db, {
      customers: path.join(dir, 'Kunden.csv'),
      items: path.join(dir, 'Artikel.csv'),
      accounts: path.join(dir, 'Konti.csv'),
      journal: path.join(dir, 'Journal.csv')
    });
    expect(report.journal.imported).toBe(1);
    const store = new Store(db);
    const entry = store.listJournalEntries()[0];
    expect(entry.debitTotalCents).toBe(entry.creditTotalCents);
    expect(entry.lines.every((l) => l.accountId > 0)).toBe(true);
    const accountIds = entry.lines.map((l) => l.accountId);
    expect(new Set(accountIds).size).toBeGreaterThanOrEqual(2);
    expect(entry.lines.some((l) => l.side === 'debit' && l.accountId === store.getBookingAccounts().openingBalanceAccountId)).toBe(true);
    db.close();
  });

  it('dry run rolls back all changes', () => {
    const dir = fixtureDir();
    const db = openDatabase(':memory:');
    const report = importAccessCsv(db, { customers: path.join(dir, 'Kunden.csv'), items: path.join(dir, 'Artikel.csv') }, { dryRun: true });
    expect(report.customers.imported).toBe(2);
    expect(new Store(db).listCustomers()).toHaveLength(0);
    db.close();
  });
});
