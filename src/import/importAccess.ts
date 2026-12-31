import fs from 'node:fs';
import { parseCsv } from './csv.js';
import { nowIso, todayIso, type Database, type Row } from '../db/database.js';
import { accountTypeForClass, buildPayoutBookingLines, buildSaleBookingLines } from '../domain/accounting.js';
import { seedDefaultBookingAccounts } from '../db/migrations.js';
import type { AccountClass, BookingAccounts } from '../shared/types.js';

export interface ImportReport {
  customers: { total: number; imported: number; skipped: number; errors: string[] };
  items: { total: number; imported: number; skipped: number; errors: string[]; sold: number; settled: number; sentinelDates: number };
  accounts: { total: number; imported: number; skipped: number; errors: string[] };
  journal: { total: number; imported: number; skipped: number; errors: string[] };
}

function parseDate(value: string | undefined): string | null {
  const v = (value ?? '').trim();
  if (!v) return null;
  const m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+.*)?$/);
  if (!m) return null;
  const [, mm, dd, yy] = m;
  let year = Number(yy);
  if (yy.length === 2) year = year >= 70 ? 1900 + year : 2000 + year;
  if (year < 1990 || year > 2100) return null;
  const month = Number(mm);
  const day = Number(dd);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${String(year).padStart(4, '0')}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
}

function parseMoneyToCents(value: string | undefined): number {
  const v = (value ?? '').trim();
  if (!v) return 0;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`invalid money: ${value}`);
  return Math.round(n * 100);
}

function parseBool(value: string | undefined): boolean {
  const v = (value ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === '-1';
}

function readCsvMaybe(path: string): Record<string, string>[] {
  if (!fs.existsSync(path)) return [];
  return parseCsv(fs.readFileSync(path, 'utf8'));
}

function mdbAccountClass(name: string, kontoTyp: string): { cls: AccountClass; isGroup: boolean } {
  if (name === 'Bilanz') return { cls: 'aktiv', isGroup: true };
  if (name === 'Erfolgsrechnung') return { cls: 'aufwand', isGroup: true };
  if (name === 'Kasse' || name === 'PC' || name === 'Bank') return { cls: 'aktiv', isGroup: false };
  if (name === 'Kreditoren') return { cls: 'passiv', isGroup: false };
  if (name === 'Kleider' || name === 'Kommission') return { cls: 'ertrag', isGroup: false };
  return { cls: kontoTyp === 'Erfolgskonto' ? 'aufwand' : 'aktiv', isGroup: false };
}

export function importAccessCsv(
  db: Database,
  paths: { customers: string; items: string; accounts?: string; journal?: string },
  opts: { dryRun?: boolean; bookLegacySales?: boolean; includeMdbJournal?: boolean } = {}
): ImportReport {
  const report: ImportReport = {
    customers: { total: 0, imported: 0, skipped: 0, errors: [] },
    items: { total: 0, imported: 0, skipped: 0, errors: [], sold: 0, settled: 0, sentinelDates: 0 },
    accounts: { total: 0, imported: 0, skipped: 0, errors: [] },
    journal: { total: 0, imported: 0, skipped: 0, errors: [] }
  };
  const customers = readCsvMaybe(paths.customers);
  const items = readCsvMaybe(paths.items);
  const accounts = paths.accounts ? readCsvMaybe(paths.accounts) : [];
  const journal = paths.journal ? readCsvMaybe(paths.journal) : [];
  report.customers.total = customers.length;
  report.items.total = items.length;
  report.accounts.total = accounts.length;
  report.journal.total = journal.length;
  const now = nowIso();

  const run = db.transaction(() => {
    const upsertCustomer = db.prepare(`INSERT INTO customers (id,customer_number,last_name,first_name,address,phone,commission_pct,created_at,updated_at)
      VALUES (@id,@customer_number,@last_name,@first_name,@address,@phone,@commission_pct,@now,@now)
      ON CONFLICT(id) DO UPDATE SET
        customer_number=excluded.customer_number, last_name=excluded.last_name, first_name=excluded.first_name,
        address=excluded.address, phone=excluded.phone, commission_pct=excluded.commission_pct, updated_at=excluded.updated_at`);
    const upsertItem = db.prepare(`INSERT INTO items (id,customer_id,product_type,description,size,price_cents,commission_pct,received_at,sold_at,settled_payout_id,created_at,updated_at)
      VALUES (@id,@customer_id,@product_type,@description,@size,@price_cents,@commission_pct,@received_at,@sold_at,@settled_payout_id,@now,@now)
      ON CONFLICT(id) DO UPDATE SET
        customer_id=excluded.customer_id, product_type=excluded.product_type, description=excluded.description, size=excluded.size,
        price_cents=excluded.price_cents, commission_pct=excluded.commission_pct, received_at=excluded.received_at,
        sold_at=CASE WHEN items.written_off_at IS NOT NULL THEN items.sold_at ELSE excluded.sold_at END,
        settled_payout_id=CASE WHEN items.written_off_at IS NOT NULL THEN items.settled_payout_id ELSE excluded.settled_payout_id END,
        updated_at=excluded.updated_at`);
    const upsertAccount = db.prepare(`INSERT INTO accounts (id,name,account_type,account_class,is_group,parent_id,opening_balance_cents)
      VALUES (@id,@name,@account_type,@account_class,@is_group,@parent_id,@opening_balance_cents)
      ON CONFLICT(id) DO UPDATE SET
        name=excluded.name, account_type=excluded.account_type, account_class=excluded.account_class,
        is_group=excluded.is_group, parent_id=excluded.parent_id, opening_balance_cents=excluded.opening_balance_cents`);

    const knownCustomerIds = new Set<number>();
    for (const r of customers) {
      try {
        const id = Number(r.ID1);
        const customer_number = Number(r.ID);
        if (!Number.isFinite(id) || !Number.isFinite(customer_number)) { report.customers.skipped++; report.customers.errors.push(`customer missing id: ${JSON.stringify(r)}`); continue; }
        upsertCustomer.run({
          id, customer_number,
          last_name: r.Name ?? '',
          first_name: r.Vorname ?? '',
          address: r.Adresse ?? '',
          phone: r.Telefon ?? '',
          commission_pct: r.Komission ? Number(r.Komission) : 30,
          now
        });
        knownCustomerIds.add(id);
        report.customers.imported++;
      } catch (e) {
        report.customers.skipped++;
        report.customers.errors.push(`customer ${r.ID1}: ${(e as Error).message}`);
      }
    }

    // group settled items into synthetic payouts per (customer, settled_date), deduplicated by import_key
    const payoutGroups = new Map<string, { customerId: number; paidAt: string; items: Array<{id:number; priceCents:number; commissionPct:number}> }>();
    const parsedItems: Array<{row: Record<string,string>; receivedAt:string|null; soldAt:string|null; settledAt:string|null}> = [];
    for (const r of items) {
      const receivedAt = parseDate(r.Abgabedatum);
      const soldAt = parseDate(r.Verkaufsdatum);
      const settledAt = parseDate(r.Abgerechnet);
      if ((r.Abgabedatum && !receivedAt) || (r.Verkaufsdatum && !soldAt) || (r.Abgerechnet && !settledAt)) report.items.sentinelDates++;
      parsedItems.push({ row: r, receivedAt, soldAt, settledAt });
    }

    for (const p of parsedItems) {
      const r = p.row;
      const sold = parseBool(r.Verkauft) || !!p.soldAt;
      const settledAt = p.settledAt;
      if (sold && settledAt) {
        const key = `${r.KundeID}__${settledAt}`;
        const g = payoutGroups.get(key) ?? { customerId: Number(r.KundeID), paidAt: settledAt, items: [] };
        g.items.push({ id: Number(r.ID), priceCents: parseMoneyToCents(r.Preis), commissionPct: Number(r.Komission || 30) });
        payoutGroups.set(key, g);
      }
    }

    const payoutIdByItem = new Map<number, number>();
    const findPayoutByKey = db.prepare(`SELECT id FROM payouts WHERE import_key = ?`);
    const updatePayout = db.prepare(`UPDATE payouts SET customer_id=?, paid_at=?, total_sale_cents=?, amount_exact_cents=?, amount_paid_cents=?, rounding_delta_cents=?, item_count=?, note=? WHERE id=?`);
    const insertPayout = db.prepare(`INSERT INTO payouts (customer_id,paid_at,total_sale_cents,amount_exact_cents,amount_paid_cents,rounding_delta_cents,item_count,note,import_key)
      VALUES (?,?,?,?,?,?,?,?,?)`);
    for (const g of payoutGroups.values()) {
      if (!knownCustomerIds.has(g.customerId)) { report.items.errors.push(`payout group references missing customer ${g.customerId}`); continue; }
      const importKey = `mdb:${g.customerId}:${g.paidAt}`;
      const totalSaleCents = g.items.reduce((s, i) => s + i.priceCents, 0);
      const amountExactCents = g.items.reduce((s, i) => s + Math.round((i.priceCents * (100 - i.commissionPct)) / 100), 0);
      const amountPaidCents = Math.round(amountExactCents / 5) * 5;
      const existing = findPayoutByKey.get(importKey) as Row | undefined;
      let payoutId: number;
      if (existing) {
        payoutId = Number(existing.id);
        updatePayout.run(g.customerId, g.paidAt, totalSaleCents, amountExactCents, amountPaidCents, amountPaidCents - amountExactCents, g.items.length, 'imported from Access', payoutId);
      } else {
        const info = insertPayout.run(g.customerId, g.paidAt, totalSaleCents, amountExactCents, amountPaidCents, amountPaidCents - amountExactCents, g.items.length, 'imported from Access', importKey);
        payoutId = Number(info.lastInsertRowid);
      }
      for (const it of g.items) payoutIdByItem.set(it.id, payoutId);
    }

    const manualSettledPayout = db.prepare(`SELECT p.id FROM items i JOIN payouts p ON p.id=i.settled_payout_id WHERE i.id=? AND p.import_key IS NULL`);
    for (const p of parsedItems) {
      const r = p.row;
      try {
        const id = Number(r.ID);
        const customerId = Number(r.KundeID);
        if (!knownCustomerIds.has(customerId)) { report.items.skipped++; report.items.errors.push(`item ${id}: missing customer ${customerId}`); continue; }
        const sold = parseBool(r.Verkauft) || !!p.soldAt;
        let settledPayoutId = payoutIdByItem.get(id) ?? null;
        if (manualSettledPayout.get(id)) {
          const cur = db.prepare(`SELECT settled_payout_id FROM items WHERE id=?`).get(id) as Row | undefined;
          settledPayoutId = cur?.settled_payout_id != null ? Number(cur.settled_payout_id) : null;
        }
        const soldAt = sold ? (p.soldAt ?? p.receivedAt ?? p.settledAt ?? null) : null;
        upsertItem.run({
          id,
          customer_id: customerId,
          product_type: r.Artikel ?? '',
          description: r.Beschreib ?? '',
          size: r['Grösse'] ?? r['Groesse'] ?? '',
          price_cents: parseMoneyToCents(r.Preis),
          commission_pct: r.Komission ? Number(r.Komission) : 30,
          received_at: p.receivedAt,
          sold_at: soldAt,
          settled_payout_id: settledPayoutId,
          now
        });
        report.items.imported++;
        if (soldAt) report.items.sold++;
        if (settledPayoutId) report.items.settled++;
      } catch (e) {
        report.items.skipped++;
        report.items.errors.push(`item ${r.ID}: ${(e as Error).message}`);
      }
    }

    const mdbAccountIds = new Set<number>();
    for (const r of accounts) {
      const id = Number(r.ID);
      if (Number.isFinite(id)) mdbAccountIds.add(id);
    }

    if (accounts.length > 0) {
      // Before any journal entry exists, replace seeded placeholder accounts so MDB IDs (2..13) apply 1:1.
      const journalCount = Number((db.prepare(`SELECT COUNT(*) as n FROM journal_entries`).get() as Row).n);
      if (journalCount === 0) {
        db.exec(`UPDATE accounts SET parent_id = NULL`);
        db.exec(`DELETE FROM accounts`);
        db.exec(`DELETE FROM meta WHERE key = 'booking_accounts'`);
      }
      for (const r of accounts) {
        try {
          const id = Number(r.ID);
          if (!Number.isFinite(id)) { report.accounts.skipped++; continue; }
          const parentRaw = r.SuperKonto ? Number(r.SuperKonto) : null;
          const parentId = parentRaw && parentRaw > 0 ? parentRaw : null;
          const name = r.Kontobezeichnung ?? '';
          const kontoTyp = r.KontoTyp ?? accountTypeForClass('aktiv');
          const { cls, isGroup } = mdbAccountClass(name, kontoTyp);
          upsertAccount.run({
            id,
            name,
            account_type: kontoTyp,
            account_class: cls,
            is_group: isGroup ? 1 : 0,
            parent_id: parentId,
            opening_balance_cents: parseMoneyToCents(r.Eroeffnungssaldo)
          });
          report.accounts.imported++;
        } catch (e) {
          report.accounts.skipped++;
          report.accounts.errors.push(`account ${r.ID}: ${(e as Error).message}`);
        }
      }
      seedDefaultBookingAccounts(db);
    }

    const cfgRow = db.prepare(`SELECT value FROM meta WHERE key='booking_accounts'`).get() as Row | undefined;
    const booking = cfgRow ? (JSON.parse(String(cfgRow.value)) as BookingAccounts) : null;
    const postableIds = new Set<number>((db.prepare(`SELECT id FROM accounts WHERE is_group=0`).all() as Row[]).map((r) => Number(r.id)));

    if (opts.bookLegacySales && booking) {
      const findSale = db.prepare(`SELECT id FROM journal_entries WHERE source_type='sale' AND source_id=? LIMIT 1`);
      const findPayout = db.prepare(`SELECT id FROM journal_entries WHERE source_type='payout' AND source_id=? LIMIT 1`);
      const insertLegacyEntry = db.prepare(`INSERT INTO journal_entries (entry_date,text,source_type,source_id,storno_of_id,legacy_id,created_at)
        VALUES (@entryDate,@text,@sourceType,@sourceId,NULL,NULL,@now)`);
      const insertLegacyLine = db.prepare(`INSERT INTO journal_lines (entry_id,account_id,side,amount_cents) VALUES (?,?,?,?)`);
      const bookEntry = (entryDate: string, text: string, sourceType: 'sale' | 'payout', sourceId: number, lines: ReturnType<typeof buildSaleBookingLines>) => {
        if (lines.length < 2) return;
        const info = insertLegacyEntry.run({ entryDate, text, sourceType, sourceId, now });
        const entryId = Number(info.lastInsertRowid);
        for (const l of lines) insertLegacyLine.run(entryId, l.accountId, l.side, l.amountCents);
      };

      const soldRows = db.prepare(
        `SELECT id, price_cents, commission_pct, sold_at, product_type FROM items
         WHERE sold_at IS NOT NULL AND sold_at LIKE '____-__-__' ORDER BY sold_at, id`
      ).all() as Row[];
      for (const r of soldRows) {
        const itemId = Number(r.id);
        if (findSale.get(itemId)) continue;
        const priceCents = Number(r.price_cents);
        if (priceCents <= 0) continue;
        const lines = buildSaleBookingLines(priceCents, Number(r.commission_pct), booking.cashAccountId, booking.customerCreditAccountId, booking.commissionAccountId);
        const product = String(r.product_type ?? '').trim();
        bookEntry(String(r.sold_at), `Verkauf Artikel #${itemId}${product ? ' ' + product : ''}`, 'sale', itemId, lines);
      }

      const payoutRows = db.prepare(
        `SELECT id, paid_at, amount_exact_cents, amount_paid_cents FROM payouts
         WHERE import_key IS NOT NULL AND paid_at LIKE '____-__-__' ORDER BY id`
      ).all() as Row[];
      for (const p of payoutRows) {
        const payoutId = Number(p.id);
        if (findPayout.get(payoutId)) continue;
        const lines = buildPayoutBookingLines(
          Number(p.amount_exact_cents), Number(p.amount_paid_cents),
          booking.customerCreditAccountId, booking.cashAccountId, booking.commissionAccountId
        );
        bookEntry(String(p.paid_at), `Auszahlung Abrechnung #${payoutId} (importiert)`, 'payout', payoutId, lines);
      }
    }

    if (opts.includeMdbJournal === false) return;

    // Import MDB journal rows idempotently via legacy_id, writing balanced journal_lines.
    const fallbackAccountId = booking?.openingBalanceAccountId && postableIds.has(booking.openingBalanceAccountId)
      ? booking.openingBalanceAccountId
      : (postableIds.values().next().value as number | undefined);

    const findByLegacyId = db.prepare(`SELECT id FROM journal_entries WHERE legacy_id=? AND source_type='mdb_import'`);
    const insertJournal = db.prepare(`INSERT INTO journal_entries (entry_date,text,source_type,source_id,storno_of_id,legacy_id,created_at)
      VALUES (@entryDate,@text,'mdb_import',NULL,NULL,@legacyId,@now)`);
    const insertJournalLine = db.prepare(`INSERT INTO journal_lines (entry_id,account_id,side,amount_cents) VALUES (?,?,?,?)`);

    for (const r of journal) {
      try {
        const id = Number(r.ID);
        if (!Number.isFinite(id)) { report.journal.skipped++; continue; }
        if (findByLegacyId.get(id)) { report.journal.skipped++; continue; }
        const amountCents = parseMoneyToCents(r.Betrag);
        if (amountCents <= 0) {
          report.journal.skipped++;
          report.journal.errors.push(`journal ${id}: non-positive amount ${amountCents}`);
          continue;
        }
        const rawDebit = r.Sollkonto ? Number(r.Sollkonto) : null;
        const rawCredit = r.Habenkonto ? Number(r.Habenkonto) : null;
        const known = (id: number | null): id is number =>
          id != null && postableIds.has(id) && (accounts.length === 0 || mdbAccountIds.has(id));
        let debitId = known(rawDebit) ? rawDebit : (fallbackAccountId ?? null);
        let creditId = known(rawCredit) ? rawCredit : (fallbackAccountId ?? null);
        if (debitId != null && creditId != null && debitId === creditId) {
          const alt = [...postableIds].find((aid) => aid !== creditId);
          if (alt != null) debitId = alt;
        }
        if (debitId == null || creditId == null || debitId === creditId) {
          report.journal.skipped++;
          report.journal.errors.push(`journal ${id}: no two distinct postable accounts available`);
          continue;
        }
        if ((rawDebit == null || rawDebit !== debitId) || (rawCredit == null || rawCredit !== creditId)) {
          report.journal.errors.push(`journal ${id}: unknown or non-postable account reference replaced with ${debitId}/${creditId}`);
        }
        const info = insertJournal.run({
          entryDate: parseDate(r.Datum) ?? todayIso(),
          text: (r.Buchungstext ?? '').trim() || `MDB-Import #${id}`,
          legacyId: id,
          now
        });
        const entryId = Number(info.lastInsertRowid);
        insertJournalLine.run(entryId, debitId, 'debit', amountCents);
        insertJournalLine.run(entryId, creditId, 'credit', amountCents);
        report.journal.imported++;
      } catch (e) {
        report.journal.skipped++;
        report.journal.errors.push(`journal ${r.ID}: ${(e as Error).message}`);
      }
    }

    if (opts.dryRun) throw new Error('__DRY_RUN_ROLLBACK__');
  });

  try { run(); } catch (e) { if (!(e instanceof Error) || e.message !== '__DRY_RUN_ROLLBACK__') throw e; }
  return report;
}
