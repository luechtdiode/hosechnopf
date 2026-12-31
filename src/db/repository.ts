import type { Database, Row } from './database.js';
import { computePayout } from '../domain/payout.js';
import { customerShareCents } from '../domain/money.js';
import {
  accountFamily,
  accountTypeForClass,
  buildPayoutBookingLines,
  buildSaleBookingLines,
  invertJournalLines,
  isAccountClass,
  isValidIsoDate,
  validateJournalDraft
} from '../domain/accounting.js';
import type {
  Account,
  AccountBalance,
  AccountClass,
  AccountStatement,
  AccountStatementRow,
  BookingAccounts,
  ClosingStatus,
  Customer,
  Item,
  JournalEntry,
  JournalFilter,
  JournalLine,
  JournalLineInput,
  JournalSourceType,
  OpenCreditCustomerGroup,
  OpenCreditItem,
  OpeningStatus,
  Payout
} from '../shared/types.js';
import { nowIso, todayIso } from './database.js';

const META_BOOKING_KEY = 'booking_accounts';
const OPEN_CREDIT_CONDITION = 'sold_at IS NOT NULL AND settled_payout_id IS NULL AND written_off_at IS NULL';
const writeOffMetaKey = (entryId: number) => `writeoff_items:${entryId}`;

const toCustomer = (r: Row): Customer => ({
  id: Number(r.id),
  customerNumber: Number(r.customer_number),
  lastName: String(r.last_name ?? ''),
  firstName: String(r.first_name ?? ''),
  address: String(r.address ?? ''),
  phone: String(r.phone ?? ''),
  commissionPct: Number(r.commission_pct),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at)
});

const toItem = (r: Row): Item => ({
  id: Number(r.id),
  customerId: Number(r.customer_id),
  productType: String(r.product_type ?? ''),
  description: String(r.description ?? ''),
  size: String(r.size ?? ''),
  priceCents: Number(r.price_cents),
  commissionPct: Number(r.commission_pct),
  receivedAt: (r.received_at as string | null) ?? null,
  soldAt: (r.sold_at as string | null) ?? null,
  settledPayoutId: r.settled_payout_id == null ? null : Number(r.settled_payout_id),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at)
});

export class Store {
  constructor(private db: Database) {}

  listCustomers(search?: string): Customer[] {
    if (search && search.trim()) {
      const q = `%${search.trim().toLowerCase()}%`;
      const rows = this.db.prepare(
        `SELECT * FROM customers WHERE lower(last_name) LIKE ? OR lower(first_name) LIKE ? OR CAST(customer_number AS TEXT) LIKE ?
         ORDER BY last_name, first_name, customer_number`
      ).all(q, q, q) as Row[];
      return rows.map(toCustomer);
    }
    return (this.db.prepare(`SELECT * FROM customers ORDER BY last_name, first_name, customer_number`).all() as Row[]).map(toCustomer);
  }

  getCustomer(id: number): Customer | undefined {
    const r = this.db.prepare(`SELECT * FROM customers WHERE id = ?`).get(id) as Row | undefined;
    return r ? toCustomer(r) : undefined;
  }

  nextCustomerNumber(): number {
    const r = this.db.prepare(`SELECT COALESCE(MAX(customer_number), 0) + 1 AS n FROM customers`).get() as Row;
    return Number(r.n);
  }

  createCustomer(input: Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>): Customer {
    const now = nowIso();
    const info = this.db.prepare(
      `INSERT INTO customers (customer_number,last_name,first_name,address,phone,commission_pct,created_at,updated_at)
       VALUES (@customerNumber,@lastName,@firstName,@address,@phone,@commissionPct,@now,@now)`
    ).run({ ...input, now });
    return this.getCustomer(Number(info.lastInsertRowid))!;
  }

  updateCustomer(id: number, patch: Partial<Omit<Customer, 'id' | 'createdAt' | 'updatedAt'>>): Customer {
    const cur = this.getCustomer(id);
    if (!cur) throw new Error('customer not found');
    const next = { ...cur, ...patch, updatedAt: nowIso() };
    this.db.prepare(
      `UPDATE customers SET customer_number=@customerNumber,last_name=@lastName,first_name=@firstName,address=@address,phone=@phone,
        commission_pct=@commissionPct,updated_at=@updatedAt WHERE id=@id`
    ).run(next);
    return this.getCustomer(id)!;
  }

  deleteCustomer(id: number): void {
    const dep = this.db.prepare(`SELECT COUNT(*) as n FROM items WHERE customer_id=?`).get(id) as Row;
    if (Number(dep.n) > 0) throw new Error('customer has items');
    this.db.prepare(`DELETE FROM customers WHERE id=?`).run(id);
  }

  listItems(customerId: number, status: 'available' | 'sold' | 'settled'): Item[] {
    const where = status === 'available'
      ? 'sold_at IS NULL AND settled_payout_id IS NULL AND written_off_at IS NULL'
      : status === 'sold'
        ? OPEN_CREDIT_CONDITION
        : '(settled_payout_id IS NOT NULL OR written_off_at IS NOT NULL)';
    const rows = this.db.prepare(`SELECT * FROM items WHERE customer_id=? AND ${where} ORDER BY received_at DESC, id DESC`).all(customerId) as Row[];
    return rows.map(toItem);
  }

  createItems(customerId: number, count: number, input: Omit<Item, 'id' | 'customerId' | 'soldAt' | 'settledPayoutId' | 'createdAt' | 'updatedAt'>): Item[] {
    if (count < 1 || count > 200) throw new Error('count must be 1..200');
    const now = nowIso();
    const stmt = this.db.prepare(
      `INSERT INTO items (customer_id,product_type,description,size,price_cents,commission_pct,received_at,sold_at,settled_payout_id,created_at,updated_at)
       VALUES (@customerId,@productType,@description,@size,@priceCents,@commissionPct,@receivedAt,NULL,NULL,@now,@now)`
    );
    const ids: number[] = [];
    const tx = this.db.transaction(() => {
      for (let i = 0; i < count; i++) ids.push(Number(stmt.run({ customerId, ...input, now }).lastInsertRowid));
    });
    tx();
    return ids.map((id) => toItem(this.db.prepare(`SELECT * FROM items WHERE id=?`).get(id) as Row));
  }

  updateItem(id: number, patch: Partial<Pick<Item, 'productType' | 'description' | 'size' | 'priceCents' | 'commissionPct' | 'receivedAt'>>): Item {
    const r = this.db.prepare(`SELECT * FROM items WHERE id=?`).get(id) as Row | undefined;
    if (!r) throw new Error('item not found');
    if (r.settled_payout_id != null || r.written_off_at != null) throw new Error('settled or written off item cannot be edited');
    const cur = toItem(r);
    const next = { ...cur, ...patch, updatedAt: nowIso() };
    this.db.prepare(`UPDATE items SET product_type=@productType,description=@description,size=@size,price_cents=@priceCents,commission_pct=@commissionPct,received_at=@receivedAt,updated_at=@updatedAt WHERE id=@id`).run(next);
    return toItem(this.db.prepare(`SELECT * FROM items WHERE id=?`).get(id) as Row);
  }

  deleteItem(id: number): void {
    const r = this.db.prepare(`SELECT sold_at, settled_payout_id, written_off_at FROM items WHERE id=?`).get(id) as Row | undefined;
    if (!r) throw new Error('item not found');
    if (r.sold_at != null || r.settled_payout_id != null || r.written_off_at != null) throw new Error('only available items can be deleted');
    this.db.prepare(`DELETE FROM items WHERE id=?`).run(id);
  }

  markSold(itemId: number, soldAt = todayIso(), paymentAccountId?: number): Item {
    return this.db.transaction(() => {
      if (!isValidIsoDate(soldAt)) throw new Error('soldAt must be a valid YYYY-MM-DD date');
      const r = this.db.prepare(`SELECT * FROM items WHERE id=?`).get(itemId) as Row | undefined;
      if (!r) throw new Error('item not found');
      if (r.sold_at != null) throw new Error('item already sold');
      if (r.settled_payout_id != null) throw new Error('item already settled');
      const priceCents = Number(r.price_cents);
      const commissionPct = Number(r.commission_pct);
      const booking = this.getBookingAccounts();
      const paymentId = paymentAccountId ?? booking.cashAccountId;
      if (priceCents > 0) {
        const lines = buildSaleBookingLines(priceCents, commissionPct, paymentId, booking.customerCreditAccountId, booking.commissionAccountId);
        this.insertEntryInternal({
          entryDate: soldAt,
          text: `Verkauf Artikel #${itemId}${r.product_type ? ' ' + String(r.product_type) : ''}`,
          lines,
          sourceType: 'sale',
          sourceId: itemId
        });
      }
      this.db.prepare(`UPDATE items SET sold_at=?, updated_at=? WHERE id=?`).run(soldAt, nowIso(), itemId);
      return toItem(this.db.prepare(`SELECT * FROM items WHERE id=?`).get(itemId) as Row);
    })();
  }

  undoSale(itemId: number): Item {
    return this.db.transaction(() => {
      const r = this.db.prepare(`SELECT * FROM items WHERE id=?`).get(itemId) as Row | undefined;
      if (!r) throw new Error('item not found');
      if (r.settled_payout_id != null) throw new Error('settled item cannot be undone as sale');
      if (r.written_off_at != null) throw new Error('written off item cannot be undone as sale');
      if (r.sold_at == null) throw new Error('item is not sold');
      const lastSaleRow = this.db.prepare(`SELECT id FROM journal_entries WHERE source_type='sale' AND source_id=? ORDER BY id DESC LIMIT 1`).get(itemId) as Row | undefined;
      const lastSale = lastSaleRow ? this.getJournalEntry(Number(lastSaleRow.id)) : undefined;
      const booking = this.getBookingAccounts();
      if (lastSale && lastSale.reversedById == null) {
        this.createStornoInternal(lastSale.id, todayIso(), `Storno Verkauf Artikel #${itemId}`);
      } else {
        const shareCents = customerShareCents(Number(r.price_cents), Number(r.commission_pct));
        if (shareCents > 0) {
          this.insertEntryInternal({
            entryDate: todayIso(),
            text: `Verkauf rückgängig (Bestand) Artikel #${itemId}`,
            lines: [
              { accountId: booking.customerCreditAccountId, side: 'debit', amountCents: shareCents },
              { accountId: booking.openingBalanceAccountId, side: 'credit', amountCents: shareCents }
            ],
            sourceType: 'adjustment',
            sourceId: itemId
          });
        }
      }
      this.db.prepare(`UPDATE items SET sold_at=NULL, updated_at=? WHERE id=?`).run(nowIso(), itemId);
      return toItem(this.db.prepare(`SELECT * FROM items WHERE id=?`).get(itemId) as Row);
    })();
  }

  previewPayout(itemIds: number[]) {
    if (itemIds.length === 0) return { itemCount: 0, totalSaleCents: 0, amountExactCents: 0, amountPaidCents: 0, roundingDeltaCents: 0, lines: [] };
    const placeholders = itemIds.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT * FROM items WHERE id IN (${placeholders})`).all(...itemIds) as Row[];
    return computePayout(rows.map((r) => ({ itemId: Number(r.id), priceCents: Number(r.price_cents), commissionPct: Number(r.commission_pct) })));
  }

  createPayout(customerId: number, itemIds: number[], paidAt = todayIso(), note?: string, paymentAccountId?: number): { payout: Payout; items: Item[] } {
    if (itemIds.length === 0) throw new Error('select at least one item');
    const tx = this.db.transaction(() => {
      if (!isValidIsoDate(paidAt)) throw new Error('paidAt must be a valid YYYY-MM-DD date');
      const placeholders = itemIds.map(() => '?').join(',');
      const rows = this.db.prepare(`SELECT * FROM items WHERE id IN (${placeholders})`).all(...itemIds) as Row[];
      if (rows.length !== itemIds.length) throw new Error('one or more items not found');
      for (const r of rows) {
        if (Number(r.customer_id) !== customerId) throw new Error('item belongs to different customer');
        if (r.sold_at == null) throw new Error('item is not sold');
        if (r.written_off_at != null) throw new Error('item already written off');
        if (r.settled_payout_id != null) throw new Error('item already settled');
      }
      const comp = computePayout(rows.map((r) => ({ itemId: Number(r.id), priceCents: Number(r.price_cents), commissionPct: Number(r.commission_pct) })));
      const info = this.db.prepare(
        `INSERT INTO payouts (customer_id,paid_at,total_sale_cents,amount_exact_cents,amount_paid_cents,rounding_delta_cents,item_count,note)
         VALUES (?,?,?,?,?,?,?,?)`
      ).run(customerId, paidAt, comp.totalSaleCents, comp.amountExactCents, comp.amountPaidCents, comp.roundingDeltaCents, comp.itemCount, note ?? null);
      const payoutId = Number(info.lastInsertRowid);
      this.db.prepare(`UPDATE items SET settled_payout_id=?, updated_at=? WHERE id IN (${placeholders})`).run(payoutId, nowIso(), ...itemIds);

      const booking = this.getBookingAccounts();
      const paymentId = paymentAccountId ?? booking.cashAccountId;
      const lines = buildPayoutBookingLines(comp.amountExactCents, comp.amountPaidCents, booking.customerCreditAccountId, paymentId, booking.commissionAccountId);
      if (lines.length >= 2) {
        this.insertEntryInternal({
          entryDate: paidAt,
          text: `Auszahlung Abrechnung #${payoutId} (${comp.itemCount} Artikel)`,
          lines,
          sourceType: 'payout',
          sourceId: payoutId
        });
      }

      const payout = this.db.prepare(`SELECT * FROM payouts WHERE id=?`).get(payoutId) as Row;
      const settled = this.db.prepare(`SELECT * FROM items WHERE settled_payout_id=? ORDER BY id`).all(payoutId) as Row[];
      return { payout: this.toPayout(payout), items: settled.map(toItem) };
    });
    return tx();
  }

  undoPayout(payoutId: number): { customerId: number; itemIds: number[] } {
    const tx = this.db.transaction(() => {
      const p = this.db.prepare(`SELECT * FROM payouts WHERE id=?`).get(payoutId) as Row | undefined;
      if (!p) throw new Error('payout not found');
      const amountExactCents = Number(p.amount_exact_cents);

      const lastPayoutRow = this.db.prepare(`SELECT id FROM journal_entries WHERE source_type='payout' AND source_id=? ORDER BY id DESC LIMIT 1`).get(payoutId) as Row | undefined;
      const lastPayout = lastPayoutRow ? this.getJournalEntry(Number(lastPayoutRow.id)) : undefined;
      if (lastPayout && lastPayout.reversedById == null) {
        this.createStornoInternal(lastPayout.id, todayIso(), `Storno Auszahlung Abrechnung #${payoutId}`);
      } else if (amountExactCents > 0) {
        const booking = this.getBookingAccounts();
        this.insertEntryInternal({
          entryDate: todayIso(),
          text: `Guthaben wiederhergestellt (Abrechnung #${payoutId} Bestand)`,
          lines: [
            { accountId: booking.openingBalanceAccountId, side: 'debit', amountCents: amountExactCents },
            { accountId: booking.customerCreditAccountId, side: 'credit', amountCents: amountExactCents }
          ],
          sourceType: 'adjustment',
          sourceId: payoutId
        });
      }

      const items = this.db.prepare(`SELECT id FROM items WHERE settled_payout_id=?`).all(payoutId) as Row[];
      const itemIds = items.map((r) => Number(r.id));
      this.db.prepare(`UPDATE items SET settled_payout_id=NULL, updated_at=? WHERE settled_payout_id=?`).run(nowIso(), payoutId);
      this.db.prepare(`DELETE FROM payouts WHERE id=?`).run(payoutId);
      return { customerId: Number(p.customer_id), itemIds };
    });
    return tx();
  }

  reportOverview(date = todayIso()) {
    const dailyIncome = this.db.prepare(`SELECT COALESCE(SUM(price_cents),0) as v FROM items WHERE sold_at = ?`).get(date) as Row;
    const dailyPayouts = this.db.prepare(`SELECT COALESCE(SUM(amount_paid_cents),0) as v FROM payouts WHERE paid_at = ?`).get(date) as Row;
    const openCredit = this.db.prepare(`SELECT COALESCE(SUM(price_cents),0) as sales, COUNT(*) as n FROM items WHERE ${OPEN_CREDIT_CONDITION}`).get() as Row;
    const openCreditExactCents = this.getOpenCustomerCreditCents();
    const totalTurnover = this.db.prepare(`SELECT COALESCE(SUM(price_cents),0) as v FROM items WHERE sold_at IS NOT NULL`).get() as Row;

    const booking = this.getBookingAccounts();
    const cashAcc = this.getAccount(booking.cashAccountId);
    const cashMove = this.db.prepare(
      `SELECT COALESCE(SUM(CASE WHEN l.side='debit' THEN l.amount_cents ELSE -l.amount_cents END),0) as v
       FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id
       WHERE l.account_id=? AND e.entry_date=?`
    ).get(booking.cashAccountId, date) as Row;
    const cashTotal = this.db.prepare(
      `SELECT COALESCE(SUM(CASE WHEN l.side='debit' THEN l.amount_cents ELSE -l.amount_cents END),0) as v
       FROM journal_lines l WHERE l.account_id=?`
    ).get(booking.cashAccountId) as Row;
    const cashBalanceCents = (cashAcc ? cashAcc.openingBalanceCents : 0) + Number(cashTotal.v);

    return {
      date,
      dailyIncomeCents: Number(dailyIncome.v),
      dailyPayoutsCents: Number(dailyPayouts.v),
      openCreditSalesCents: Number(openCredit.sales),
      openCreditCount: Number(openCredit.n),
      openCreditExactCents,
      totalTurnoverCents: Number(totalTurnover.v),
      cashBalanceCents,
      dailyCashMovementCents: Number(cashMove.v)
    };
  }

  // ---------- Konti ----------

  private toAccount(r: Row): Account {
    return {
      id: Number(r.id),
      name: String(r.name ?? ''),
      accountType: String(r.account_type ?? ''),
      accountClass: String(r.account_class || 'aktiv') as AccountClass,
      isGroup: Number(r.is_group) === 1,
      parentId: r.parent_id == null ? null : Number(r.parent_id),
      openingBalanceCents: Number(r.opening_balance_cents)
    };
  }

  listAccounts(): Account[] {
    return (this.db.prepare(`SELECT * FROM accounts ORDER BY id`).all() as Row[]).map((r) => this.toAccount(r));
  }

  getAccount(id: number): Account | undefined {
    const r = this.db.prepare(`SELECT * FROM accounts WHERE id=?`).get(id) as Row | undefined;
    return r ? this.toAccount(r) : undefined;
  }

  private validateAccountHierarchy(name: string, accountClass: AccountClass, parentId: number | null, selfId?: number): void {
    if (!name || !name.trim()) throw new Error('account name must not be empty');
    if (!isAccountClass(accountClass)) throw new Error('invalid accountClass');
    if (parentId == null) return;
    if (selfId != null && parentId === selfId) throw new Error('account cannot be its own parent');
    const all = new Map(this.listAccounts().map((a) => [a.id, a]));
    const parent = all.get(parentId);
    if (!parent) throw new Error('parent account not found');
    if (accountFamily(parent.accountClass) !== accountFamily(accountClass)) {
      throw new Error('parent account belongs to a different account family (Bilanz vs. Erfolg)');
    }
    if (selfId != null) {
      let cursor: number | null = parentId;
      const seen = new Set<number>();
      while (cursor != null) {
        if (cursor === selfId) throw new Error('account hierarchy cycle');
        if (seen.has(cursor)) break;
        seen.add(cursor);
        cursor = all.get(cursor)?.parentId ?? null;
      }
    }
  }

  createAccount(input: {
    name: string;
    accountClass: AccountClass;
    accountType?: string;
    parentId?: number | null;
    openingBalanceCents?: number;
    isGroup?: boolean;
  }): Account {
    const accountType = accountTypeForClass(input.accountClass);
    if (input.accountType && input.accountType !== accountType) throw new Error('accountType does not match accountClass');
    this.validateAccountHierarchy(input.name, input.accountClass, input.parentId ?? null);
    const info = this.db.prepare(`INSERT INTO accounts (name,account_type,account_class,is_group,parent_id,opening_balance_cents) VALUES (?,?,?,?,?,?)`)
      .run(input.name.trim(), accountType, input.accountClass, input.isGroup ? 1 : 0, input.parentId ?? null, input.openingBalanceCents ?? 0);
    return this.getAccount(Number(info.lastInsertRowid))!;
  }

  updateAccount(id: number, patch: Partial<Pick<Account, 'name' | 'accountClass' | 'parentId' | 'openingBalanceCents' | 'isGroup'>>): Account {
    const cur = this.getAccount(id);
    if (!cur) throw new Error('account not found');
    const next = { ...cur, ...patch };
    this.validateAccountHierarchy(next.name, next.accountClass, next.parentId, id);
    if (next.isGroup && !cur.isGroup) {
      const used = this.db.prepare(`SELECT COUNT(*) as n FROM journal_lines WHERE account_id=?`).get(id) as Row;
      if (Number(used.n) > 0) throw new Error('account with journal lines cannot become a group account');
    }
    this.db.prepare(`UPDATE accounts SET name=?, account_type=?, account_class=?, is_group=?, parent_id=?, opening_balance_cents=? WHERE id=?`)
      .run(next.name.trim(), accountTypeForClass(next.accountClass), next.accountClass, next.isGroup ? 1 : 0, next.parentId, next.openingBalanceCents, id);
    return this.getAccount(id)!;
  }

  deleteAccount(id: number): void {
    const cur = this.getAccount(id);
    if (!cur) throw new Error('account not found');
    const used = this.db.prepare(`SELECT COUNT(*) as n FROM journal_lines WHERE account_id=?`).get(id) as Row;
    if (Number(used.n) > 0) throw new Error('account has journal entries and cannot be deleted');
    const children = this.db.prepare(`SELECT COUNT(*) as n FROM accounts WHERE parent_id=?`).get(id) as Row;
    if (Number(children.n) > 0) throw new Error('account has sub-accounts and cannot be deleted');
    this.db.prepare(`DELETE FROM accounts WHERE id=?`).run(id);
  }

  getAccountBalances(opts?: { to?: string }): AccountBalance[] {
    const all = this.listAccounts();
    const sql = opts?.to
      ? `SELECT l.account_id, SUM(CASE WHEN l.side='debit' THEN l.amount_cents ELSE 0 END) as d, SUM(CASE WHEN l.side='credit' THEN l.amount_cents ELSE 0 END) as c
         FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE e.entry_date<=? GROUP BY l.account_id`
      : `SELECT l.account_id, SUM(CASE WHEN l.side='debit' THEN l.amount_cents ELSE 0 END) as d, SUM(CASE WHEN l.side='credit' THEN l.amount_cents ELSE 0 END) as c
         FROM journal_lines l GROUP BY l.account_id`;
    const sums = new Map<number, { d: number; c: number }>();
    for (const r of (opts?.to ? this.db.prepare(sql).all(opts.to) : this.db.prepare(sql).all()) as Row[]) {
      sums.set(Number(r.account_id), { d: Number(r.d), c: Number(r.c) });
    }
    return all.map((a) => {
      const s = sums.get(a.id) ?? { d: 0, c: 0 };
      return { ...a, debitCents: s.d, creditCents: s.c, balanceCents: a.openingBalanceCents + s.d - s.c };
    });
  }

  // ---------- Buchhaltungs-Konfiguration & Journal ----------

  getBookingAccounts(): BookingAccounts {
    const row = this.db.prepare(`SELECT value FROM meta WHERE key=?`).get(META_BOOKING_KEY) as Row | undefined;
    if (!row) throw new Error('booking accounts not configured');
    const cfg = JSON.parse(String(row.value)) as BookingAccounts;
    const all = this.listAccounts();
    for (const key of ['cashAccountId', 'customerCreditAccountId', 'commissionAccountId', 'openingBalanceAccountId', 'writeOffAccountId', 'profitCarryforwardAccountId'] as const) {
      const acc = all.find((a) => a.id === Number(cfg[key]));
      if (!acc || acc.isGroup) throw new Error(`configured booking account ${key} is missing or not postable`);
    }
    return cfg;
  }

  updateBookingAccounts(patch: Partial<BookingAccounts>): BookingAccounts {
    const next = { ...this.getBookingAccounts(), ...patch };
    const all = this.listAccounts();
    for (const key of ['cashAccountId', 'customerCreditAccountId', 'commissionAccountId', 'openingBalanceAccountId', 'writeOffAccountId', 'profitCarryforwardAccountId'] as const) {
      const acc = all.find((a) => a.id === next[key]);
      if (!acc || acc.isGroup) throw new Error(`booking account ${key} is invalid or a group account`);
    }
    this.db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`).run(META_BOOKING_KEY, JSON.stringify(next));
    return next;
  }

  getOpenCustomerCreditCents(): number {
    const rows = this.db.prepare(`SELECT price_cents, commission_pct FROM items WHERE ${OPEN_CREDIT_CONDITION}`).all() as Row[];
    return rows.reduce((s, r) => s + customerShareCents(Number(r.price_cents), Number(r.commission_pct)), 0);
  }

  listOpenCustomerCredits(): OpenCreditCustomerGroup[] {
    const rows = this.db.prepare(
      `SELECT i.*, c.customer_number, c.last_name, c.first_name
       FROM items i JOIN customers c ON c.id = i.customer_id
       WHERE i.sold_at IS NOT NULL AND i.settled_payout_id IS NULL AND i.written_off_at IS NULL
       ORDER BY c.last_name, c.first_name, c.customer_number, i.sold_at, i.id`
    ).all() as Row[];
    const groups = new Map<number, OpenCreditCustomerGroup>();
    for (const r of rows) {
      const customerId = Number(r.customer_id);
      const firstName = String(r.first_name ?? '').trim();
      const lastName = String(r.last_name ?? '').trim();
      const customerName = `${lastName}${lastName && firstName ? ' ' : ''}${firstName}` || `#${r.customer_number}`;
      const item: OpenCreditItem = {
        itemId: Number(r.id),
        customerId,
        customerNumber: Number(r.customer_number),
        customerName,
        productType: String(r.product_type ?? ''),
        description: String(r.description ?? ''),
        size: String(r.size ?? ''),
        priceCents: Number(r.price_cents),
        commissionPct: Number(r.commission_pct),
        customerShareCents: customerShareCents(Number(r.price_cents), Number(r.commission_pct)),
        soldAt: (r.sold_at as string | null) ?? null
      };
      let group = groups.get(customerId);
      if (!group) {
        group = { customerId, customerNumber: Number(r.customer_number), customerName, itemCount: 0, totalShareCents: 0, items: [] };
        groups.set(customerId, group);
      }
      group.items.push(item);
      group.itemCount += 1;
      group.totalShareCents += item.customerShareCents;
    }
    return Array.from(groups.values());
  }

  writeOffOpenCredits(
    opts: { all?: boolean; itemIds?: number[] },
    writtenOffAt = todayIso(),
    accountId?: number,
    note?: string
  ): { journalEntry: JournalEntry | null; itemIds: number[]; customerIds: number[]; totalShareCents: number } {
    return this.db.transaction(() => {
      if (!isValidIsoDate(writtenOffAt)) throw new Error('writtenOffAt must be a valid YYYY-MM-DD date');
      let targetIds: number[];
      if (opts.all) {
        targetIds = (this.db.prepare(`SELECT id FROM items WHERE ${OPEN_CREDIT_CONDITION} ORDER BY id`).all() as Row[]).map((r) => Number(r.id));
      } else {
        const unique = Array.from(new Set(opts.itemIds ?? []));
        if (unique.length === 0) throw new Error('select at least one open credit item to write off');
        const placeholders = unique.map(() => '?').join(',');
        const rows = this.db.prepare(
          `SELECT id FROM items WHERE id IN (${placeholders}) AND ${OPEN_CREDIT_CONDITION}`
        ).all(...unique) as Row[];
        const found = new Set(rows.map((r) => Number(r.id)));
        if (found.size !== unique.length) throw new Error('one or more selected items are not open customer credits');
        targetIds = unique.sort((a, b) => a - b);
      }
      if (targetIds.length === 0) throw new Error('no open customer credits to write off');

      const placeholders = targetIds.map(() => '?').join(',');
      const itemRows = this.db.prepare(`SELECT customer_id, price_cents, commission_pct FROM items WHERE id IN (${placeholders})`).all(...targetIds) as Row[];
      const customerIds = Array.from(new Set(itemRows.map((r) => Number(r.customer_id)))).sort((a, b) => a - b);
      const totalShareCents = itemRows.reduce((s, r) => s + customerShareCents(Number(r.price_cents), Number(r.commission_pct)), 0);

      const booking = this.getBookingAccounts();
      const targetAccountId = accountId ?? booking.writeOffAccountId;
      const targetAccount = this.getAccount(targetAccountId);
      if (!targetAccount || targetAccount.isGroup) throw new Error('writeoff target account is invalid or a group account');
      if (targetAccountId === booking.customerCreditAccountId) throw new Error('writeoff target account must differ from Kundenkreditoren');

      this.db.prepare(`UPDATE items SET written_off_at=?, updated_at=? WHERE id IN (${placeholders})`).run(writtenOffAt, nowIso(), ...targetIds);

      let entry: JournalEntry | null = null;
      if (totalShareCents > 0) {
        const defaultText = `Abschreibung offene Kundenguthaben (${targetIds.length} Artikel, ${customerIds.length} Kunden)`;
        entry = this.insertEntryInternal({
          entryDate: writtenOffAt,
          text: note && note.trim() ? note.trim() : defaultText,
          lines: [
            { accountId: booking.customerCreditAccountId, side: 'debit', amountCents: totalShareCents },
            { accountId: targetAccountId, side: 'credit', amountCents: totalShareCents }
          ],
          sourceType: 'writeoff'
        });
        this.db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`).run(writeOffMetaKey(entry.id), JSON.stringify(targetIds));
      }

      return { journalEntry: entry, itemIds: targetIds, customerIds, totalShareCents };
    })();
  }

  private restoreWrittenOffItemsForEntry(entryId: number): void {
    const row = this.db.prepare(`SELECT value FROM meta WHERE key=?`).get(writeOffMetaKey(entryId)) as Row | undefined;
    if (!row) return;
    const itemIds = (JSON.parse(String(row.value)) as number[]).filter((n) => Number.isInteger(n) && n > 0);
    if (itemIds.length === 0) return;
    const placeholders = itemIds.map(() => '?').join(',');
    this.db.prepare(`UPDATE items SET written_off_at=NULL, updated_at=? WHERE id IN (${placeholders}) AND written_off_at IS NOT NULL AND settled_payout_id IS NULL`)
      .run(nowIso(), ...itemIds);
  }

  getOpeningStatus(): OpeningStatus {
    const existing = this.db.prepare(
      `SELECT e.id FROM journal_entries e WHERE e.source_type='opening' AND NOT EXISTS (SELECT 1 FROM journal_entries s WHERE s.storno_of_id=e.id) ORDER BY e.id DESC LIMIT 1`
    ).get() as Row | undefined;
    return { amountCents: this.getOpenCustomerCreditCents(), existingEntryId: existing ? Number(existing.id) : null };
  }

  createOpeningEntry(entryDate = todayIso()): JournalEntry {
    return this.db.transaction(() => {
      const status = this.getOpeningStatus();
      if (status.existingEntryId != null) return this.getJournalEntry(status.existingEntryId)!;
      if (status.amountCents <= 0) throw new Error('no open customer credit to book');
      const booking = this.getBookingAccounts();
      return this.insertEntryInternal({
        entryDate,
        text: 'Eröffnungsbuchung offene Kundenguthaben',
        lines: [
          { accountId: booking.openingBalanceAccountId, side: 'debit', amountCents: status.amountCents },
          { accountId: booking.customerCreditAccountId, side: 'credit', amountCents: status.amountCents }
        ],
        sourceType: 'opening'
      });
    })();
  }

  private getUnclosedPnlAccounts(cutoffDate: string): Array<{ id: number; balanceCents: number }> {
    const rows = this.db.prepare(
      `SELECT l.account_id, l.side, l.amount_cents
       FROM journal_lines l
       JOIN journal_entries e ON e.id = l.entry_id
       JOIN accounts a ON a.id = l.account_id
       WHERE e.entry_date <= ?
         AND a.is_group = 0
         AND a.account_class IN ('aufwand','ertrag')
         AND e.source_type <> 'closing'
         AND NOT (e.source_type = 'storno' AND e.storno_of_id IN (SELECT id FROM journal_entries WHERE source_type='closing'))`
    ).all(cutoffDate) as Row[];
    const byAccount = new Map<number, number>();
    for (const r of rows) {
      const id = Number(r.account_id);
      const delta = r.side === 'debit' ? Number(r.amount_cents) : -Number(r.amount_cents);
      byAccount.set(id, (byAccount.get(id) ?? 0) + delta);
    }
    return Array.from(byAccount.entries())
      .map(([id, balanceCents]) => ({ id, balanceCents }))
      .filter((a) => a.balanceCents !== 0)
      .sort((a, b) => a.id - b.id);
  }

  getClosingStatus(cutoffDate = todayIso()): ClosingStatus {
    if (!isValidIsoDate(cutoffDate)) throw new Error('cutoffDate must be a valid YYYY-MM-DD date');
    const pAndL = this.getUnclosedPnlAccounts(cutoffDate);
    const profitCents = pAndL.reduce((sum, a) => sum - a.balanceCents, 0);
    const existing = this.db.prepare(
      `SELECT e.id FROM journal_entries e WHERE e.source_type='closing' AND e.entry_date=? AND NOT EXISTS (SELECT 1 FROM journal_entries s WHERE s.storno_of_id=e.id) ORDER BY e.id DESC LIMIT 1`
    ).get(cutoffDate) as Row | undefined;
    const after = this.db.prepare(
      `SELECT COUNT(*) as n FROM journal_entries
       WHERE entry_date > ?
         AND source_type <> 'closing'
         AND NOT (source_type = 'storno' AND storno_of_id IN (SELECT id FROM journal_entries WHERE source_type='closing'))`
    ).get(cutoffDate) as Row;
    return {
      cutoffDate,
      profitCents,
      accountCount: pAndL.length,
      existingEntryId: existing ? Number(existing.id) : null,
      hasEntriesAfterCutoff: Number(after.n) > 0
    };
  }

  createClosingEntry(cutoffDate = todayIso(), profitCarryforwardAccountId?: number): JournalEntry {
    return this.db.transaction(() => {
      if (!isValidIsoDate(cutoffDate)) throw new Error('cutoffDate must be a valid YYYY-MM-DD date');
      const status = this.getClosingStatus(cutoffDate);
      if (status.existingEntryId != null) return this.getJournalEntry(status.existingEntryId)!;
      if (status.hasEntriesAfterCutoff) {
        throw new Error('cannot close: there are journal entries after the cutoff date (storno or move them first)');
      }
      if (status.accountCount === 0) throw new Error('no P&L account balances to close on this date');

      const booking = this.getBookingAccounts();
      const targetId = profitCarryforwardAccountId ?? booking.profitCarryforwardAccountId;
      const target = this.getAccount(targetId);
      if (!target || target.isGroup) throw new Error('profit carryforward account is invalid or a group account');
      if (target.accountClass === 'aufwand' || target.accountClass === 'ertrag') {
        throw new Error('profit carryforward account must be a balance sheet account (aktiv/passiv)');
      }

      const pAndL = this.getUnclosedPnlAccounts(cutoffDate);
      const lines: JournalLineInput[] = pAndL.map((a) => ({
        accountId: a.id,
        side: a.balanceCents > 0 ? 'credit' : 'debit',
        amountCents: Math.abs(a.balanceCents)
      }));
      const profitCents = pAndL.reduce((sum, a) => sum - a.balanceCents, 0);
      if (profitCents !== 0) {
        lines.push({
          accountId: targetId,
          side: profitCents > 0 ? 'credit' : 'debit',
          amountCents: Math.abs(profitCents)
        });
      }

      return this.insertEntryInternal({
        entryDate: cutoffDate,
        text: `Bilanzabschluss per ${cutoffDate}`,
        lines,
        sourceType: 'closing'
      });
    })();
  }

  private insertEntryInternal(opts: {
    entryDate: string;
    text: string;
    lines: JournalLineInput[];
    sourceType: JournalSourceType;
    sourceId?: number | null;
    stornoOfId?: number | null;
    legacyId?: number | null;
  }): JournalEntry {
    validateJournalDraft({ entryDate: opts.entryDate, text: opts.text, lines: opts.lines });
    const accountsById = new Map(this.listAccounts().map((a) => [a.id, a]));
    for (const l of opts.lines) {
      const acc = accountsById.get(l.accountId);
      if (!acc) throw new Error(`account ${l.accountId} not found`);
      if (acc.isGroup) throw new Error(`account ${acc.name} is a group account and not postable`);
    }
    const info = this.db.prepare(
      `INSERT INTO journal_entries (entry_date, text, source_type, source_id, storno_of_id, legacy_id, created_at)
       VALUES (@entryDate, @text, @sourceType, @sourceId, @stornoOfId, @legacyId, @createdAt)`
    ).run({
      entryDate: opts.entryDate,
      text: opts.text.trim(),
      sourceType: opts.sourceType,
      sourceId: opts.sourceId ?? null,
      stornoOfId: opts.stornoOfId ?? null,
      legacyId: opts.legacyId ?? null,
      createdAt: nowIso()
    });
    const id = Number(info.lastInsertRowid);
    const insLine = this.db.prepare(`INSERT INTO journal_lines (entry_id, account_id, side, amount_cents) VALUES (?,?,?,?)`);
    for (const l of opts.lines) insLine.run(id, l.accountId, l.side, l.amountCents);
    return this.getJournalEntry(id)!;
  }

  private createStornoInternal(originalId: number, entryDate: string, text?: string): JournalEntry {
    const original = this.getJournalEntry(originalId);
    if (!original) throw new Error('journal entry not found');
    if (original.sourceType === 'storno') throw new Error('storno entries cannot be stornoed again');
    if (original.reversedById != null) throw new Error('journal entry is already reversed');
    const storno = this.insertEntryInternal({
      entryDate,
      text: (text ?? `Storno: ${original.text}`).slice(0, 500),
      lines: invertJournalLines(original.lines),
      sourceType: 'storno',
      sourceId: original.sourceId,
      stornoOfId: original.id
    });
    if (original.sourceType === 'writeoff') {
      this.restoreWrittenOffItemsForEntry(original.id);
    }
    return storno;
  }

  createJournalEntry(input: { entryDate: string; text: string; lines: JournalLineInput[] }): JournalEntry {
    return this.db.transaction(() => this.insertEntryInternal({ ...input, sourceType: 'manual' }))();
  }

  stornoJournalEntry(entryId: number, entryDate = todayIso()): JournalEntry {
    return this.db.transaction(() => this.createStornoInternal(entryId, entryDate))();
  }

  private hydrateEntries(rows: Row[]): JournalEntry[] {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => Number(r.id));
    const placeholders = ids.map(() => '?').join(',');
    const lineRows = this.db.prepare(`SELECT * FROM journal_lines WHERE entry_id IN (${placeholders}) ORDER BY id`).all(...ids) as Row[];
    const linesByEntry = new Map<number, JournalLine[]>();
    for (const lr of lineRows) {
      const entryId = Number(lr.entry_id);
      const arr = linesByEntry.get(entryId) ?? [];
      arr.push({ id: Number(lr.id), entryId, accountId: Number(lr.account_id), side: lr.side as JournalLine['side'], amountCents: Number(lr.amount_cents) });
      linesByEntry.set(entryId, arr);
    }
    const revRows = this.db.prepare(`SELECT id, storno_of_id FROM journal_entries WHERE storno_of_id IN (${placeholders})`).all(...ids) as Row[];
    const revByOriginal = new Map<number, number>();
    for (const r of revRows) {
      const key = Number(r.storno_of_id);
      if (!revByOriginal.has(key)) revByOriginal.set(key, Number(r.id));
    }
    return rows.map((r) => {
      const id = Number(r.id);
      const lines = linesByEntry.get(id) ?? [];
      return {
        id,
        entryDate: String(r.entry_date),
        text: String(r.text),
        sourceType: String(r.source_type) as JournalSourceType,
        sourceId: r.source_id == null ? null : Number(r.source_id),
        stornoOfId: r.storno_of_id == null ? null : Number(r.storno_of_id),
        legacyId: r.legacy_id == null ? null : Number(r.legacy_id),
        createdAt: String(r.created_at),
        reversedById: revByOriginal.get(id) ?? null,
        lines,
        debitTotalCents: lines.filter((l) => l.side === 'debit').reduce((s, l) => s + l.amountCents, 0),
        creditTotalCents: lines.filter((l) => l.side === 'credit').reduce((s, l) => s + l.amountCents, 0)
      };
    });
  }

  getJournalEntry(id: number): JournalEntry | undefined {
    const row = this.db.prepare(`SELECT * FROM journal_entries WHERE id=?`).get(id) as Row | undefined;
    if (!row) return undefined;
    return this.hydrateEntries([row])[0];
  }

  listJournalEntries(filter?: JournalFilter): JournalEntry[] {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.from) { clauses.push('e.entry_date >= ?'); params.push(filter.from); }
    if (filter?.to) { clauses.push('e.entry_date <= ?'); params.push(filter.to); }
    if (filter?.accountId) {
      clauses.push('EXISTS (SELECT 1 FROM journal_lines jl WHERE jl.entry_id=e.id AND jl.account_id=?)');
      params.push(filter.accountId);
    }
    if (filter?.search?.trim()) {
      clauses.push('e.text LIKE ?');
      params.push(`%${filter.search.trim()}%`);
    }
    const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
    const rows = this.db.prepare(`SELECT e.* FROM journal_entries e ${where} ORDER BY e.entry_date DESC, e.id DESC`).all(...params) as Row[];
    return this.hydrateEntries(rows);
  }

  getAccountStatement(accountId: number, opts?: { from?: string; to?: string }): AccountStatement {
    const account = this.getAccount(accountId);
    if (!account) throw new Error('account not found');
    let preSum = 0;
    if (opts?.from) {
      const preRow = this.db.prepare(
        `SELECT COALESCE(SUM(CASE WHEN l.side='debit' THEN l.amount_cents ELSE -l.amount_cents END),0) as v
         FROM journal_lines l JOIN journal_entries e ON e.id=l.entry_id WHERE l.account_id=? AND e.entry_date < ?`
      ).get(accountId, opts.from) as Row;
      preSum = Number(preRow.v);
    }
    const openingBalanceCents = account.openingBalanceCents + preSum;

    const params: unknown[] = [accountId];
    let where = 'l.account_id=?';
    if (opts?.from) { where += ' AND e.entry_date >= ?'; params.push(opts.from); }
    if (opts?.to) { where += ' AND e.entry_date <= ?'; params.push(opts.to); }
    const lineRows = this.db.prepare(
      `SELECT l.*, e.entry_date, e.text as entry_text, e.source_type FROM journal_lines l
       JOIN journal_entries e ON e.id=l.entry_id WHERE ${where} ORDER BY e.entry_date ASC, e.id ASC, l.id ASC`
    ).all(...params) as Row[];

    const entryIds = [...new Set(lineRows.map((r) => Number(r.entry_id)))];
    const counterByEntry = new Map<number, string[]>();
    const namesById = new Map(this.listAccounts().map((a) => [a.id, a.name]));
    if (entryIds.length > 0) {
      const ph = entryIds.map(() => '?').join(',');
      const allLines = this.db.prepare(`SELECT * FROM journal_lines WHERE entry_id IN (${ph})`).all(...entryIds) as Row[];
      for (const el of allLines) {
        const eid = Number(el.entry_id);
        const aid = Number(el.account_id);
        if (aid !== accountId) {
          const arr = counterByEntry.get(eid) ?? [];
          const n = namesById.get(aid) ?? String(aid);
          if (!arr.includes(n)) arr.push(n);
          counterByEntry.set(eid, arr);
        }
      }
    }

    let running = openingBalanceCents;
    const rows: AccountStatementRow[] = lineRows.map((r) => {
      const amount = Number(r.amount_cents);
      const side = r.side as JournalLine['side'];
      running += side === 'debit' ? amount : -amount;
      return {
        entryId: Number(r.entry_id),
        entryDate: String(r.entry_date),
        text: String(r.entry_text),
        side,
        amountCents: amount,
        counterpartNames: counterByEntry.get(Number(r.entry_id)) ?? [],
        isStorno: String(r.source_type) === 'storno',
        balanceCents: running
      };
    });
    return { account, openingBalanceCents, closingBalanceCents: running, rows };
  }

  listPayouts(customerId?: number): Payout[] {
    const rows = (customerId
      ? this.db.prepare(`SELECT * FROM payouts WHERE customer_id=? ORDER BY paid_at DESC, id DESC`).all(customerId)
      : this.db.prepare(`SELECT * FROM payouts ORDER BY paid_at DESC, id DESC`).all()) as Row[];
    return rows.map((r) => this.toPayout(r));
  }

  getPayoutExportData(payoutId: number) {
    const row = this.db.prepare(`SELECT * FROM payouts WHERE id=?`).get(payoutId) as Row | undefined;
    if (!row) return undefined;
    const payout = this.toPayout(row);
    const customer = this.getCustomer(payout.customerId);
    if (!customer) return undefined;
    const items = (this.db.prepare(`SELECT * FROM items WHERE settled_payout_id=? ORDER BY id`).all(payoutId) as Row[]).map(toItem);
    return { payout, items, customer };
  }

  private toPayout(r: Row): Payout {
    return {
      id: Number(r.id), customerId: Number(r.customer_id), paidAt: String(r.paid_at),
      totalSaleCents: Number(r.total_sale_cents), amountExactCents: Number(r.amount_exact_cents),
      amountPaidCents: Number(r.amount_paid_cents), roundingDeltaCents: Number(r.rounding_delta_cents),
      itemCount: Number(r.item_count), note: (r.note as string | null) ?? null
    };
  }
}
