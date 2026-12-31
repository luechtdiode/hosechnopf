import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from '../src/import/csv.js';
import { openDatabase } from '../src/db/database.js';
import { importAccessCsv } from '../src/import/importAccess.js';

const [, , srcDir = 'export', outDir = 'export-anonym', outDb = 'db/dev-anonym.sqlite'] = process.argv;

const FIRST = ['Alex','Bela','Chris','Dana','Eli','Fran','Gabi','Hajo','Ira','Jan','Kim','Lea','Max','Noa','Ole','Pat','Quinn','Remy','Sam','Toni','Uli','Val','Wen','Xan','Yves','Zuri'];
const LAST = ['Apfel','Birne','Ceder','Distel','Eiche','Farn','Ginster','Hasel','Ilex','Jasmin','Klee','Linde','Mohn','Nelke','Orange','Palme','Quitte','Rose','Salbei','Tulpe','Ulme','Veilchen','Wacholder','Yukka','Zeder'];
const STREETS = ['Musterweg','Beispielstrasse','Testgasse','Demoweg','Lindenstrasse','Bahnhofstrasse','Dorfweg','Kirchgasse','Gartenweg','Bergstrasse','Sonnenweg','Feldstrasse','Ringweg','Hauptstrasse','Muehlenweg'];
const CITIES = ['1000 Teststadt','2000 Beispielburg','3000 Demodorf','4000 Musterwil','5000 Samplehausen','6000 Platzhaltdorf','7000 Neustadt','8000 Altstadt'];

function mulberry32(seed: number) {
  let t = seed >>> 0;
  return () => {
    t += 0x6D2B79F5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
function pick<T>(rnd: () => number, arr: T[]): T { return arr[Math.floor(rnd() * arr.length)]; }

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}
function toCsv(headers: string[], rows: Record<string, string>[]): string {
  const lines = [headers.join(',')];
  for (const row of rows) lines.push(headers.map((h) => csvEscape(row[h] ?? '')).join(','));
  return lines.join('\n') + '\n';
}

fs.mkdirSync(outDir, { recursive: true });

const customers = parseCsv(fs.readFileSync(path.join(srcDir, 'Kunden.csv'), 'utf8'));
const anonCustomers = customers.map((r) => {
  const id = Number(r.ID1 || r.ID || 0);
  const rnd = mulberry32(id * 2654435761);
  const first = pick(rnd, FIRST);
  const last = pick(rnd, LAST);
  const streetNo = 1 + Math.floor(rnd() * 120);
  const street = pick(rnd, STREETS);
  const city = pick(rnd, CITIES);
  const phone = `0${Math.floor(rnd() * 9) + 1}${Math.floor(rnd() * 90) + 10} ${String(Math.floor(rnd() * 900) + 100)} ${String(Math.floor(rnd() * 90) + 10)} ${String(Math.floor(rnd() * 90) + 10)}`;
  return {
    ID1: r.ID1 ?? '',
    ID: r.ID ?? '',
    Vorname: first,
    Name: last,
    Adresse: `${street} ${streetNo}, ${city}`,
    Telefon: phone,
    Komission: r.Komission ?? '30'
  };
});

const custHeaders = ['ID1', 'ID', 'Vorname', 'Name', 'Adresse', 'Telefon', 'Komission'];
fs.writeFileSync(path.join(outDir, 'Kunden.csv'), toCsv(custHeaders, anonCustomers), 'utf8');

// Copy non-personal CSVs unchanged
for (const name of ['Artikel.csv', 'Konti.csv', 'Journal.csv']) {
  fs.copyFileSync(path.join(srcDir, name), path.join(outDir, name));
}

// Build fresh sqlite from anonymized CSVs
const resolvedDb = path.resolve(outDb);
fs.mkdirSync(path.dirname(resolvedDb), { recursive: true });
if (fs.existsSync(resolvedDb)) fs.unlinkSync(resolvedDb);
for (const ext of ['-shm', '-wal']) { try { fs.unlinkSync(resolvedDb + ext); } catch {} }
const db = openDatabase(resolvedDb);
const report = importAccessCsv(db, {
  customers: path.join(outDir, 'Kunden.csv'),
  items: path.join(outDir, 'Artikel.csv'),
  accounts: path.join(outDir, 'Konti.csv'),
  journal: path.join(outDir, 'Journal.csv')
}, { bookLegacySales: true, includeMdbJournal: false });

const fk = (db.prepare(`SELECT COUNT(*) as n FROM pragma_foreign_key_check`).get() as { n: number }).n;
const counts = {
  customers: (db.prepare(`SELECT COUNT(*) as n FROM customers`).get() as { n: number }).n,
  items: (db.prepare(`SELECT COUNT(*) as n FROM items`).get() as { n: number }).n,
  journal: (db.prepare(`SELECT COUNT(*) as n FROM journal_entries`).get() as { n: number }).n
};
db.close();

console.log(JSON.stringify({ outDir, outDb: resolvedDb, counts, foreignKeyViolations: fk, report: { customers: report.customers.imported, items: report.items.imported, accounts: report.accounts.imported, journalImported: report.journal.imported } }, null, 2));
