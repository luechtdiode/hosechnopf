import fs from 'node:fs';
import path from 'node:path';
import { openDatabase } from '../src/db/database.js';
import { Store } from '../src/db/repository.js';
import { importAccessCsv } from '../src/import/importAccess.js';

const [, , dirArg = 'export', outDb = 'db/hosechnopf-rebuilt.sqlite'] = process.argv;
const resolvedOut = path.resolve(outDb);
fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
if (fs.existsSync(resolvedOut)) fs.unlinkSync(resolvedOut);

const db = openDatabase(resolvedOut);
const report = importAccessCsv(db, {
  customers: path.join(dirArg, 'Kunden.csv'),
  items: path.join(dirArg, 'Artikel.csv'),
  accounts: path.join(dirArg, 'Konti.csv'),
  journal: path.join(dirArg, 'Journal.csv')
}, { bookLegacySales: true, includeMdbJournal: false });

const s = new Store(db);
const balances = s.getAccountBalances();
const nonGroup = balances.filter((a) => !a.isGroup);
const sum = nonGroup.reduce((acc, a) => acc + a.balanceCents, 0);
const booking = s.getBookingAccounts();
const cash = nonGroup.find((a) => a.id === booking.cashAccountId);
const cc = nonGroup.find((a) => a.id === booking.customerCreditAccountId);
const comm = nonGroup.find((a) => a.id === booking.commissionAccountId);
const openCredit = s.getOpenCustomerCreditCents();
const journal = s.listJournalEntries();
const fk = (db.prepare(`SELECT COUNT(*) as n FROM pragma_foreign_key_check`).get() as { n: number }).n;

const result = {
  outDb: resolvedOut,
  report,
  counts: {
    customers: (db.prepare(`SELECT COUNT(*) as n FROM customers`).get() as { n: number }).n,
    items: (db.prepare(`SELECT COUNT(*) as n FROM items`).get() as { n: number }).n,
    payouts: (db.prepare(`SELECT COUNT(*) as n FROM payouts`).get() as { n: number }).n,
    journal: journal.length,
    sales: journal.filter((e) => e.sourceType === 'sale').length,
    payoutsBooked: journal.filter((e) => e.sourceType === 'payout').length
  },
  balances: {
    cash: cash?.balanceCents ?? null,
    customerCredit: cc?.balanceCents ?? null,
    commission: comm?.balanceCents ?? null,
    sumNonGroup: sum,
    openCreditExactCents: openCredit,
    creditInvariant: Math.abs(-(cc?.balanceCents ?? 0) - openCredit) === 0
  },
  foreignKeyViolations: fk
};
console.log(JSON.stringify(result, null, 2));
db.close();
