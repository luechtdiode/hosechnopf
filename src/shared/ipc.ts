import { z } from 'zod';

export const channels = {
  dbInfo: 'db:info',
  dbOpen: 'db:open',
  dbNew: 'db:new',
  customersList: 'customers:list',
  customersCreate: 'customers:create',
  customersUpdate: 'customers:update',
  customersDelete: 'customers:delete',
  itemsList: 'items:list',
  itemsCreate: 'items:create',
  itemsUpdate: 'items:update',
  itemsDelete: 'items:delete',
  itemsSell: 'items:sell',
  itemsUndoSale: 'items:undoSale',
  payoutsPreview: 'payouts:preview',
  payoutsCreate: 'payouts:create',
  payoutsUndo: 'payouts:undo',
  payoutsList: 'payouts:list',
  payoutsExport: 'payouts:export',
  reportOverview: 'report:overview',
  accountsList: 'accounts:list',
  accountsCreate: 'accounts:create',
  accountsUpdate: 'accounts:update',
  accountsDelete: 'accounts:delete',
  accountsBalances: 'accounts:balances',
  bookingConfigGet: 'bookkeeping:config:get',
  bookingConfigUpdate: 'bookkeeping:config:update',
  journalList: 'journal:list',
  journalCreate: 'journal:create',
  journalStorno: 'journal:storno',
  journalStatement: 'journal:statement',
  journalOpeningStatus: 'journal:opening:status',
  journalOpeningCreate: 'journal:opening:create',
  journalClosingStatus: 'journal:closing:status',
  journalClosingCreate: 'journal:closing:create',
  writeoffsList: 'writeoffs:list',
  writeoffsCreate: 'writeoffs:create'
} as const;

const id = z.number().int().positive();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
const accountClass = z.enum(['aktiv', 'passiv', 'aufwand', 'ertrag']);

export const schemas = {
  customersList: z.string().optional(),
  customersCreate: z.object({
    customerNumber: z.number().int().nonnegative(),
    lastName: z.string().default(''),
    firstName: z.string().default(''),
    address: z.string().default(''),
    phone: z.string().default(''),
    commissionPct: z.number().min(0).max(100)
  }),
  customersUpdate: z.object({ id, patch: z.object({
    customerNumber: z.number().int().nonnegative().optional(),
    lastName: z.string().optional(),
    firstName: z.string().optional(),
    address: z.string().optional(),
    phone: z.string().optional(),
    commissionPct: z.number().min(0).max(100).optional()
  }) }),
  id,
  itemsList: z.object({ customerId: id, status: z.enum(['available', 'sold', 'settled']) }),
  itemsCreate: z.object({
    customerId: id,
    count: z.number().int().min(1).max(200),
    input: z.object({
      productType: z.string().default(''),
      description: z.string().default(''),
      size: z.string().default(''),
      priceCents: z.number().int().nonnegative(),
      commissionPct: z.number().min(0).max(100),
      receivedAt: z.string().nullable()
    })
  }),
  itemsUpdate: z.object({
    id,
    patch: z.object({
      productType: z.string().optional(),
      description: z.string().optional(),
      size: z.string().optional(),
      priceCents: z.number().int().nonnegative().optional(),
      commissionPct: z.number().min(0).max(100).optional(),
      receivedAt: z.string().nullable().optional()
    })
  }),
  itemsSell: z.object({
    id,
    soldAt: isoDate.optional(),
    paymentAccountId: id.optional()
  }),
  itemIds: z.array(id).min(1).max(1000),
  payoutsCreate: z.object({
    customerId: id,
    itemIds: z.array(id).min(1),
    paidAt: isoDate.optional(),
    note: z.string().optional(),
    paymentAccountId: id.optional()
  }),
  payoutsList: id.optional(),
  reportOverview: isoDate.optional(),
  accountsCreate: z.object({
    name: z.string().min(1),
    accountClass,
    accountType: z.string().optional(),
    parentId: id.nullable().optional().default(null),
    openingBalanceCents: z.number().int().default(0),
    isGroup: z.boolean().optional()
  }),
  accountsUpdate: z.object({
    id,
    patch: z.object({
      name: z.string().min(1).optional(),
      accountClass: accountClass.optional(),
      parentId: id.nullable().optional(),
      openingBalanceCents: z.number().int().optional(),
      isGroup: z.boolean().optional()
    })
  }),
  accountsBalances: z.object({ to: isoDate.optional() }).optional(),
  bookingConfigUpdate: z.object({
    cashAccountId: id.optional(),
    customerCreditAccountId: id.optional(),
    commissionAccountId: id.optional(),
    openingBalanceAccountId: id.optional(),
    writeOffAccountId: id.optional(),
    profitCarryforwardAccountId: id.optional()
  }),
  journalFilter: z.object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    accountId: id.optional(),
    search: z.string().optional()
  }).optional(),
  journalCreate: z.object({
    entryDate: isoDate,
    text: z.string().min(1),
    lines: z.array(z.object({
      accountId: id,
      side: z.enum(['debit', 'credit']),
      amountCents: z.number().int().positive()
    })).min(2)
  }),
  journalStorno: z.object({
    entryId: id,
    entryDate: isoDate.optional()
  }),
  journalStatement: z.object({
    accountId: id,
    from: isoDate.optional(),
    to: isoDate.optional()
  }),
  journalOpeningCreate: z.object({
    entryDate: isoDate.optional()
  }).optional(),
  journalClosingStatus: z.object({
    cutoffDate: isoDate.optional()
  }).optional(),
  journalClosingCreate: z.object({
    cutoffDate: isoDate.optional(),
    profitCarryforwardAccountId: id.optional()
  }).optional(),
  writeoffsCreate: z.object({
    itemIds: z.array(id).min(1).max(5000).optional(),
    all: z.boolean().optional(),
    writtenOffAt: isoDate.optional(),
    accountId: id.optional(),
    note: z.string().max(200).optional()
  }).refine((v) => v.all === true || (Array.isArray(v.itemIds) && v.itemIds.length > 0), { message: 'either all=true or itemIds is required' })
} as const;

export interface HosechnopfApi {
  db: {
    info(): Promise<import('./types.js').DbInfo | null>;
    open(): Promise<{ opened: boolean; file?: string }>;
    newFile(): Promise<{ created: boolean; file?: string }>;
  };
  customers: {
    list(search?: string): Promise<import('./types.js').Customer[]>;
    create(input: z.infer<typeof schemas.customersCreate>): Promise<import('./types.js').Customer>;
    update(id: number, patch: z.infer<typeof schemas.customersUpdate>['patch']): Promise<import('./types.js').Customer>;
    remove(id: number): Promise<void>;
  };
  items: {
    list(customerId: number, status: 'available' | 'sold' | 'settled'): Promise<import('./types.js').Item[]>;
    create(customerId: number, count: number, input: z.infer<typeof schemas.itemsCreate>['input']): Promise<import('./types.js').Item[]>;
    update(id: number, patch: z.infer<typeof schemas.itemsUpdate>['patch']): Promise<import('./types.js').Item>;
    remove(id: number): Promise<void>;
    sell(id: number, soldAt?: string, paymentAccountId?: number): Promise<import('./types.js').Item>;
    undoSale(id: number): Promise<import('./types.js').Item>;
  };
  payouts: {
    preview(itemIds: number[]): Promise<import('../domain/payout.js').PayoutComputation>;
    create(customerId: number, itemIds: number[], paidAt?: string, note?: string, paymentAccountId?: number): Promise<{ payout: import('./types.js').Payout; items: import('./types.js').Item[] }>;
    undo(payoutId: number): Promise<{ customerId: number; itemIds: number[] }>;
    list(customerId?: number): Promise<import('./types.js').Payout[]>;
    export(payoutId: number, format: 'csv' | 'bks'): Promise<{ saved: boolean; files?: string[] }>;
  };
  report: {
    overview(date?: string): Promise<{
      date: string; dailyIncomeCents: number; dailyPayoutsCents: number; openCreditSalesCents: number;
      openCreditCount: number; openCreditExactCents: number; totalTurnoverCents: number;
      cashBalanceCents: number; dailyCashMovementCents: number;
    }>;
  };
  accounts: {
    list(): Promise<import('./types.js').Account[]>;
    create(input: z.infer<typeof schemas.accountsCreate>): Promise<import('./types.js').Account>;
    update(id: number, patch: z.infer<typeof schemas.accountsUpdate>['patch']): Promise<import('./types.js').Account>;
    remove(id: number): Promise<void>;
    balances(opts?: { to?: string }): Promise<import('./types.js').AccountBalance[]>;
  };
  booking: {
    getConfig(): Promise<import('./types.js').BookingAccounts>;
    updateConfig(patch: Partial<import('./types.js').BookingAccounts>): Promise<import('./types.js').BookingAccounts>;
  };
  writeoffs: {
    list(): Promise<import('./types.js').OpenCreditCustomerGroup[]>;
    create(input: z.infer<typeof schemas.writeoffsCreate>): Promise<{ journalEntry: import('./types.js').JournalEntry | null; itemIds: number[]; customerIds: number[]; totalShareCents: number }>;
  };
  journal: {
    list(filter?: import('./types.js').JournalFilter): Promise<import('./types.js').JournalEntry[]>;
    create(input: z.infer<typeof schemas.journalCreate>): Promise<import('./types.js').JournalEntry>;
    storno(entryId: number, entryDate?: string): Promise<import('./types.js').JournalEntry>;
    statement(accountId: number, opts?: { from?: string; to?: string }): Promise<import('./types.js').AccountStatement>;
    openingStatus(): Promise<import('./types.js').OpeningStatus>;
    createOpening(entryDate?: string): Promise<import('./types.js').JournalEntry>;
    closingStatus(cutoffDate?: string): Promise<import('./types.js').ClosingStatus>;
    createClosing(cutoffDate?: string, profitCarryforwardAccountId?: number): Promise<import('./types.js').JournalEntry>;
  };
}
