export interface Customer {
  id: number;
  customerNumber: number;
  lastName: string;
  firstName: string;
  address: string;
  phone: string;
  commissionPct: number;
}

export interface Item {
  id: number;
  customerId: number;
  productType: string;
  description: string;
  size: string;
  priceCents: number;
  commissionPct: number;
  receivedAt: string | null;
  soldAt: string | null;
  settledPayoutId: number | null;
}

export type ItemStatus = 'available' | 'sold' | 'settled';

export interface Payout {
  id: number;
  customerId: number;
  paidAt: string;
  totalSaleCents: number;
  amountExactCents: number;
  amountPaidCents: number;
  roundingDeltaCents: number;
  itemCount: number;
  note: string | null;
}

export interface PayoutPreview {
  itemCount: number;
  totalSaleCents: number;
  amountExactCents: number;
  amountPaidCents: number;
  roundingDeltaCents: number;
  lines?: Array<{ itemId: number; priceCents: number; commissionPct: number; shareCents: number }>;
}

export type AccountClass = 'aktiv' | 'passiv' | 'aufwand' | 'ertrag';

export interface Account {
  id: number;
  name: string;
  accountType: string;
  accountClass: AccountClass;
  isGroup: boolean;
  parentId: number | null;
  openingBalanceCents: number;
}

export interface AccountBalance extends Account {
  debitCents: number;
  creditCents: number;
  balanceCents: number;
}

export type JournalSide = 'debit' | 'credit';
export type JournalSourceType = 'manual' | 'sale' | 'payout' | 'opening' | 'storno' | 'mdb_import' | 'adjustment' | 'writeoff' | 'closing';

export interface JournalLineInput {
  accountId: number;
  side: JournalSide;
  amountCents: number;
}

export interface JournalLine extends JournalLineInput {
  id: number;
  entryId: number;
}

export interface JournalEntry {
  id: number;
  entryDate: string;
  text: string;
  sourceType: JournalSourceType;
  sourceId: number | null;
  stornoOfId: number | null;
  legacyId: number | null;
  createdAt: string;
  reversedById: number | null;
  lines: JournalLine[];
  debitTotalCents: number;
  creditTotalCents: number;
}

export interface JournalFilter {
  from?: string;
  to?: string;
  accountId?: number;
  search?: string;
}

export interface BookingAccounts {
  cashAccountId: number;
  customerCreditAccountId: number;
  commissionAccountId: number;
  openingBalanceAccountId: number;
  writeOffAccountId: number;
  profitCarryforwardAccountId: number;
}

export interface OpeningStatus {
  amountCents: number;
  existingEntryId: number | null;
}

export interface ClosingStatus {
  cutoffDate: string;
  profitCents: number;
  accountCount: number;
  existingEntryId: number | null;
  hasEntriesAfterCutoff: boolean;
}

export interface DbInfo {
  file: string;
  name: string;
  isDevSample: boolean;
}

export interface OpenCreditItem {
  itemId: number;
  customerId: number;
  customerNumber: number;
  customerName: string;
  productType: string;
  description: string;
  size: string;
  priceCents: number;
  commissionPct: number;
  customerShareCents: number;
  soldAt: string | null;
}

export interface OpenCreditCustomerGroup {
  customerId: number;
  customerNumber: number;
  customerName: string;
  itemCount: number;
  totalShareCents: number;
  items: OpenCreditItem[];
}

export interface AccountStatementRow {
  entryId: number;
  entryDate: string;
  text: string;
  side: JournalSide;
  amountCents: number;
  counterpartNames: string[];
  isStorno: boolean;
  balanceCents: number;
}

export interface AccountStatement {
  account: Account;
  openingBalanceCents: number;
  closingBalanceCents: number;
  rows: AccountStatementRow[];
}

export interface Overview {
  date: string;
  dailyIncomeCents: number;
  dailyPayoutsCents: number;
  openCreditSalesCents: number;
  openCreditCount: number;
  openCreditExactCents: number;
  totalTurnoverCents: number;
  cashBalanceCents: number;
  dailyCashMovementCents: number;
}

export interface HosechnopfBridge {
  db: {
    info(): Promise<DbInfo | null>;
    open(): Promise<{ opened: boolean; file?: string }>;
    newFile(): Promise<{ created: boolean; file?: string }>;
  };
  customers: {
    list(search?: string): Promise<Customer[]>;
    create(input: Omit<Customer, 'id'>): Promise<Customer>;
    update(id: number, patch: Partial<Omit<Customer, 'id'>>): Promise<Customer>;
    remove(id: number): Promise<void>;
  };
  items: {
    list(customerId: number, status: ItemStatus): Promise<Item[]>;
    create(customerId: number, count: number, input: Omit<Item, 'id' | 'customerId' | 'soldAt' | 'settledPayoutId'>): Promise<Item[]>;
    update(id: number, patch: Partial<Pick<Item, 'productType' | 'description' | 'size' | 'priceCents' | 'commissionPct' | 'receivedAt'>>): Promise<Item>;
    remove(id: number): Promise<void>;
    sell(id: number, soldAt?: string, paymentAccountId?: number): Promise<Item>;
    undoSale(id: number): Promise<Item>;
  };
  payouts: {
    preview(itemIds: number[]): Promise<PayoutPreview>;
    create(customerId: number, itemIds: number[], paidAt?: string, note?: string, paymentAccountId?: number): Promise<{ payout: Payout; items: Item[] }>;
    undo(payoutId: number): Promise<{ customerId: number; itemIds: number[] }>;
    list(customerId?: number): Promise<Payout[]>;
    export(payoutId: number, format: 'csv' | 'bks'): Promise<{ saved: boolean; files?: string[] }>;
  };
  report: {
    overview(date?: string): Promise<Overview>;
  };
  accounts: {
    list(): Promise<Account[]>;
    create(input: { name: string; accountClass: AccountClass; accountType?: string; parentId?: number | null; openingBalanceCents?: number; isGroup?: boolean }): Promise<Account>;
    update(id: number, patch: Partial<Pick<Account, 'name' | 'accountClass' | 'parentId' | 'openingBalanceCents' | 'isGroup'>>): Promise<Account>;
    remove(id: number): Promise<void>;
    balances(opts?: { to?: string }): Promise<AccountBalance[]>;
  };
  booking: {
    getConfig(): Promise<BookingAccounts>;
    updateConfig(patch: Partial<BookingAccounts>): Promise<BookingAccounts>;
  };
  writeoffs: {
    list(): Promise<OpenCreditCustomerGroup[]>;
    create(input: { itemIds?: number[]; all?: boolean; writtenOffAt?: string; accountId?: number; note?: string }): Promise<{ journalEntry: JournalEntry | null; itemIds: number[]; customerIds: number[]; totalShareCents: number }>;
  };
  journal: {
    list(filter?: JournalFilter): Promise<JournalEntry[]>;
    create(input: { entryDate: string; text: string; lines: JournalLineInput[] }): Promise<JournalEntry>;
    storno(entryId: number, entryDate?: string): Promise<JournalEntry>;
    statement(accountId: number, opts?: { from?: string; to?: string }): Promise<AccountStatement>;
    openingStatus(): Promise<OpeningStatus>;
    createOpening(entryDate?: string): Promise<JournalEntry>;
    closingStatus(cutoffDate?: string): Promise<ClosingStatus>;
    createClosing(cutoffDate?: string, profitCarryforwardAccountId?: number): Promise<JournalEntry>;
  };
}
