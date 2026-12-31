export type IsoDate = string; // YYYY-MM-DD
export type IsoDateTime = string;

export interface Customer {
  id: number;
  customerNumber: number;
  lastName: string;
  firstName: string;
  address: string;
  phone: string;
  commissionPct: number;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export interface Item {
  id: number;
  customerId: number;
  productType: string;
  description: string;
  size: string;
  priceCents: number;
  commissionPct: number;
  receivedAt: IsoDate | null;
  soldAt: IsoDate | null;
  settledPayoutId: number | null;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
}

export interface Payout {
  id: number;
  customerId: number;
  paidAt: IsoDate;
  totalSaleCents: number;
  amountExactCents: number;
  amountPaidCents: number;
  roundingDeltaCents: number;
  itemCount: number;
  note: string | null;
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
  balanceCents: number; // Soll-Saldo positiv, Haben-Saldo negativ (inkl. Eröffnungssaldo)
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
  entryDate: IsoDate;
  text: string;
  sourceType: JournalSourceType;
  sourceId: number | null;
  stornoOfId: number | null;
  legacyId: number | null;
  createdAt: IsoDateTime;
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

export type ItemStatus = 'available' | 'sold' | 'settled';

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
