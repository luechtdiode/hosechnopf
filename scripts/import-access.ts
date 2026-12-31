import path from 'node:path';
import { openDatabase } from '../src/db/database.js';
import { importAccessCsv } from '../src/import/importAccess.js';

const [, , dirArg = 'export', outDb = 'db/hosechnopf.sqlite'] = process.argv;
import fs from 'node:fs';
fs.mkdirSync(path.dirname(path.resolve(outDb)), { recursive: true });

const db = openDatabase(outDb);
const report = importAccessCsv(db, {
  customers: path.join(dirArg, 'Kunden.csv'),
  items: path.join(dirArg, 'Artikel.csv'),
  accounts: path.join(dirArg, 'Konti.csv'),
  journal: path.join(dirArg, 'Journal.csv')
});
console.log(JSON.stringify(report, null, 2));
db.close();
