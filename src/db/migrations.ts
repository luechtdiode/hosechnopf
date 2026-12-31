import { nowIso, todayIso, type Database, type Row } from './database.js';
import type { AccountClass, BookingAccounts } from '../shared/types.js';
import { accountTypeForClass } from '../domain/accounting.js';

const META_BOOKING_KEY = 'booking_accounts';

function tableExists(db: Database, table: string): boolean {
  return Boolean(db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(table));
}

function columnNames(db: Database, table: string): Set<string> {
  if (!tableExists(db, table)) return new Set();
  return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map((r) => String(r.name)));
}

export function runMigrations(db: Database): void {
  db.pragma('foreign_keys = OFF');
  try {
    const tx = db.transaction(() => {
      const accCols = columnNames(db, 'accounts');
      if (accCols.size > 0 && !accCols.has('account_class')) {
        db.exec(`ALTER TABLE accounts ADD COLUMN account_class TEXT NOT NULL DEFAULT 'aktiv'`);
        db.exec(`ALTER TABLE accounts ADD COLUMN is_group INTEGER NOT NULL DEFAULT 0`);
        const rows = db.prepare(`SELECT id, name, account_type FROM accounts`).all() as Row[];
        for (const r of rows) {
          const name = String(r.name);
          const type = String(r.account_type);
          let cls: AccountClass = type === 'Erfolgskonto' ? 'aufwand' : 'aktiv';
          let isGroup = 0;
          if (name === 'Bilanz') { cls = 'aktiv'; isGroup = 1; }
          else if (name === 'Erfolgsrechnung') { cls = 'aufwand'; isGroup = 1; }
          else if (name === 'Kasse' || name === 'PC' || name === 'Bank') cls = 'aktiv';
          else if (name === 'Kreditoren') cls = 'passiv';
          else if (name === 'Kleider' || name === 'Kommission') cls = 'ertrag';
          db.prepare(`UPDATE accounts SET account_class=?, is_group=? WHERE id=?`).run(cls, isGroup, Number(r.id));
        }
      }

      const pCols = columnNames(db, 'payouts');
      if (pCols.size > 0 && !pCols.has('import_key')) {
        db.exec(`ALTER TABLE payouts ADD COLUMN import_key TEXT`);
        const legacyPayouts = db.prepare(`SELECT id, customer_id, paid_at FROM payouts WHERE note='imported from Access' ORDER BY id`).all() as Row[];
        const seen = new Set<string>();
        for (const p of legacyPayouts) {
          const key = `mdb:${Number(p.customer_id)}:${String(p.paid_at)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          db.prepare(`UPDATE payouts SET import_key=? WHERE id=?`).run(key, Number(p.id));
        }
      }

      const jCols = columnNames(db, 'journal_entries');
      if (jCols.size > 0 && jCols.has('debit_account_id')) {
        db.exec(`ALTER TABLE journal_entries RENAME TO journal_entries_old_v0`);
        db.exec(`CREATE TABLE journal_entries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          entry_date TEXT NOT NULL,
          text TEXT NOT NULL,
          source_type TEXT NOT NULL DEFAULT 'manual',
          source_id INTEGER,
          storno_of_id INTEGER REFERENCES journal_entries(id),
          legacy_id INTEGER,
          created_at TEXT NOT NULL
        )`);
        db.exec(`CREATE TABLE journal_lines (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
          account_id INTEGER NOT NULL REFERENCES accounts(id),
          side TEXT NOT NULL CHECK (side IN ('debit','credit')),
          amount_cents INTEGER NOT NULL CHECK (amount_cents > 0)
        )`);
        const validAccounts = new Set<number>((db.prepare(`SELECT id FROM accounts WHERE is_group=0`).all() as Row[]).map((r) => Number(r.id)));
        const fallbackRows = db.prepare(`SELECT id FROM accounts WHERE is_group=0 ORDER BY CASE WHEN name='Kasse' THEN 0 ELSE 1 END, id`).all() as Row[];
        const fallbackAccount = fallbackRows.length > 0 ? Number(fallbackRows[0].id) : undefined;
        const oldRows = db.prepare(`SELECT * FROM journal_entries_old_v0 ORDER BY id`).all() as Row[];
        for (const r of oldRows) {
          const amount = Number(r.amount_cents ?? 0);
          let debitId = r.debit_account_id != null ? Number(r.debit_account_id) : null;
          let creditId = r.credit_account_id != null ? Number(r.credit_account_id) : null;
          if (debitId != null && !validAccounts.has(debitId)) debitId = null;
          if (creditId != null && !validAccounts.has(creditId)) creditId = null;
          if (debitId == null && fallbackAccount) debitId = fallbackAccount;
          if (creditId == null && fallbackAccount) creditId = fallbackAccount;
          if (debitId == null || creditId == null || debitId === creditId || amount <= 0) continue;
          const rawDate = String(r.entry_date ?? '');
          const entryDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayIso();
          const text = String(r.text ?? '').trim() || 'Import';
          const info = db.prepare(
            `INSERT INTO journal_entries (id, entry_date, text, source_type, source_id, storno_of_id, legacy_id, created_at)
             VALUES (?,?,?,?,NULL,NULL,?,?)`
          ).run(Number(r.id), entryDate, text, 'mdb_import', Number(r.id), String(r.created_at ?? nowIso()));
          const newId = Number(info.lastInsertRowid);
          const insLine = db.prepare(`INSERT INTO journal_lines (entry_id, account_id, side, amount_cents) VALUES (?,?,?,?)`);
          insLine.run(newId, debitId, 'debit', amount);
          insLine.run(newId, creditId, 'credit', amount);
        }
        db.exec(`DROP TABLE journal_entries_old_v0`);
      }

      const iCols = columnNames(db, 'items');
      if (iCols.size > 0 && !iCols.has('written_off_at')) {
        db.exec(`ALTER TABLE items ADD COLUMN written_off_at TEXT`);
      }

      const jeRow = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='journal_entries'`).get() as Row | undefined;
      const ensureSourceCheck = (required: string[], createSql: string) => {
        const row = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='journal_entries'`).get() as Row | undefined;
        if (!row || required.every((v) => String(row.sql).includes(`'${v}'`))) return;
        db.pragma('legacy_alter_table = ON');
        try {
          db.exec(`ALTER TABLE journal_entries RENAME TO journal_entries_old_source`);
          db.exec(createSql);
          db.exec(`INSERT INTO journal_entries (id, entry_date, text, source_type, source_id, storno_of_id, legacy_id, created_at)
                   SELECT id, entry_date, text, source_type, source_id, storno_of_id, legacy_id, created_at FROM journal_entries_old_source`);
          db.exec(`DROP TABLE journal_entries_old_source`);
        } finally {
          db.pragma('legacy_alter_table = OFF');
        }
      };

      if (jeRow) {
        ensureSourceCheck(
          ['writeoff'],
          `CREATE TABLE journal_entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entry_date TEXT NOT NULL,
            text TEXT NOT NULL,
            source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual','sale','payout','opening','storno','mdb_import','adjustment','writeoff')),
            source_id INTEGER,
            storno_of_id INTEGER REFERENCES journal_entries(id),
            legacy_id INTEGER,
            created_at TEXT NOT NULL
          )`
        );
        ensureSourceCheck(
          ['closing'],
          `CREATE TABLE journal_entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entry_date TEXT NOT NULL,
            text TEXT NOT NULL,
            source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual','sale','payout','opening','storno','mdb_import','adjustment','writeoff','closing')),
            source_id INTEGER,
            storno_of_id INTEGER REFERENCES journal_entries(id),
            legacy_id INTEGER,
            created_at TEXT NOT NULL
          )`
        );
      }

      db.exec(`PRAGMA user_version = 3`);
    });
    tx();
  } finally {
    db.pragma('foreign_keys = ON');
  }
}

export function seedDefaultBookingAccounts(db: Database): void {
  const tx = db.transaction(() => {
    const allAccounts = db.prepare(`SELECT id, name, account_type, account_class, is_group, parent_id FROM accounts`).all() as Row[];
    const insAcc = db.prepare(`INSERT INTO accounts (name, account_type, account_class, is_group, parent_id, opening_balance_cents) VALUES (?,?,?,?,?,0)`);

    const createAccount = (name: string, cls: AccountClass, parentId: number | null, isGroup = false): number => {
      const info = insAcc.run(name, accountTypeForClass(cls), cls, isGroup ? 1 : 0, parentId);
      return Number(info.lastInsertRowid);
    };

    if (allAccounts.length === 0) {
      const cash = createAccount('Kasse', 'aktiv', null);
      const cc = createAccount('Kundenkreditoren', 'passiv', null);
      const com = createAccount('Kommission', 'ertrag', null);
      const ob = createAccount('Eröffnungsbilanz', 'passiv', null);
      const wo = createAccount('Abschreibungen', 'ertrag', null);
      const gv = createAccount('Gewinnvortrag', 'passiv', null);
      const defaults: BookingAccounts = { cashAccountId: cash, customerCreditAccountId: cc, commissionAccountId: com, openingBalanceAccountId: ob, writeOffAccountId: wo, profitCarryforwardAccountId: gv };
      db.prepare(`INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)`).run(META_BOOKING_KEY, JSON.stringify(defaults));
      return;
    }

    const findByName = (name: string) => allAccounts.find((a) => String(a.name).toLowerCase() === name.toLowerCase());
    const ensureNamed = (name: string, cls: AccountClass, parentId: number | null): number => {
      const existing = allAccounts.find((a) => String(a.name).toLowerCase() === name.toLowerCase() && Number(a.is_group) === 0);
      if (existing) return Number(existing.id);
      const id = createAccount(name, cls, parentId);
      allAccounts.push({ id, name, account_type: accountTypeForClass(cls), account_class: cls, is_group: 0, parent_id: parentId });
      return id;
    };

    const bilanzRow = findByName('Bilanz');
    const erfolgRow = findByName('Erfolgsrechnung');
    const cashRow = findByName('Kasse') ?? allAccounts.find((a) => String(a.account_class) === 'aktiv' && Number(a.is_group) === 0);

    const cashId = cashRow ? Number(cashRow.id) : createAccount('Kasse', 'aktiv', bilanzRow ? Number(bilanzRow.id) : null);
    const ccId = ensureNamed('Kundenkreditoren', 'passiv', bilanzRow ? Number(bilanzRow.id) : null);
    const comId = ensureNamed('Kommission', 'ertrag', erfolgRow ? Number(erfolgRow.id) : null);
    const obId = ensureNamed('Eröffnungsbilanz', 'passiv', bilanzRow ? Number(bilanzRow.id) : null);
    const woId = ensureNamed('Abschreibungen', 'ertrag', erfolgRow ? Number(erfolgRow.id) : null);
    const gvId = ensureNamed('Gewinnvortrag', 'passiv', bilanzRow ? Number(bilanzRow.id) : null);

    const existingMeta = db.prepare(`SELECT value FROM meta WHERE key=?`).get(META_BOOKING_KEY) as Row | undefined;
    if (!existingMeta) {
      const defaults: BookingAccounts = { cashAccountId: cashId, customerCreditAccountId: ccId, commissionAccountId: comId, openingBalanceAccountId: obId, writeOffAccountId: woId, profitCarryforwardAccountId: gvId };
      db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`).run(META_BOOKING_KEY, JSON.stringify(defaults));
    } else {
      const parsed = JSON.parse(String(existingMeta.value)) as Partial<BookingAccounts>;
      let changed = false;
      if (!parsed.writeOffAccountId) { parsed.writeOffAccountId = woId; changed = true; }
      if (!parsed.profitCarryforwardAccountId) { parsed.profitCarryforwardAccountId = gvId; changed = true; }
      if (changed) db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`).run(META_BOOKING_KEY, JSON.stringify(parsed));
    }
  });
  tx();
}
