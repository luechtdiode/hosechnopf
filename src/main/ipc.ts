import { dialog, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { buildLegacyBks, buildPayoutCsv } from '../domain/exportFormat.js';
import { channels, schemas } from '../shared/ipc.js';
import { Store } from '../db/repository.js';
import type { DbInfo } from '../shared/types.js';

export interface DbIpcHandlers {
  getDbInfo(): DbInfo | null;
  showOpenDbDialog(): Promise<{ opened: boolean; file?: string }>;
  showNewDbDialog(): Promise<{ created: boolean; file?: string }>;
}

export function registerIpc(getStore: () => Store, dbHandlers: DbIpcHandlers): void {
  const store = new Proxy({} as Store, {
    get(_target, prop) {
      const value = (getStore() as unknown as Record<PropertyKey, unknown>)[prop];
      return typeof value === 'function' ? (value as Function).bind(getStore()) : value;
    }
  });

  ipcMain.handle(channels.dbInfo, () => dbHandlers.getDbInfo());
  ipcMain.handle(channels.dbOpen, async () => dbHandlers.showOpenDbDialog());
  ipcMain.handle(channels.dbNew, async () => dbHandlers.showNewDbDialog());
  ipcMain.handle(channels.payoutsExport, async (_e, payload: unknown) => {
    const { payoutId, format } = payload as { payoutId: number; format: 'csv' | 'bks' };
    schemas.id.parse(payoutId);
    if (format !== 'csv' && format !== 'bks') throw new Error('invalid format');
    const data = store.getPayoutExportData(payoutId);
    if (!data) throw new Error('payout not found');
    const ext = format === 'csv' ? 'csv' : 'bks';
    const suggested = `Abrechnung_${data.customer.customerNumber}_${data.payout.paidAt}.${ext}`;
    const res = await dialog.showSaveDialog({ defaultPath: suggested });
    if (res.canceled || !res.filePath) return { saved: false };
    if (format === 'csv') {
      fs.writeFileSync(res.filePath, buildPayoutCsv(data.items, data.customer, data.payout), 'utf8');
      return { saved: true, files: [res.filePath] };
    }
    const tmpPath = res.filePath.replace(/\.bks$/i, '') + '.tmp';
    const { bks, tmp } = buildLegacyBks(data.items, data.customer, data.payout, { tmpFileName: path.basename(tmpPath) });
    fs.writeFileSync(tmpPath, tmp, 'latin1');
    fs.writeFileSync(res.filePath, bks, 'latin1');
    return { saved: true, files: [res.filePath, tmpPath] };
  });
  ipcMain.handle(channels.customersList, (_e, search?: string) => {
    schemas.customersList.parse(search);
    return store.listCustomers(search);
  });
  ipcMain.handle(channels.customersCreate, (_e, input: unknown) => store.createCustomer(schemas.customersCreate.parse(input)));
  ipcMain.handle(channels.customersUpdate, (_e, payload: unknown) => {
    const { id, patch } = schemas.customersUpdate.parse(payload);
    return store.updateCustomer(id, patch);
  });
  ipcMain.handle(channels.customersDelete, (_e, id: unknown) => { store.deleteCustomer(schemas.id.parse(id)); });

  ipcMain.handle(channels.itemsList, (_e, payload: unknown) => {
    const { customerId, status } = schemas.itemsList.parse(payload);
    return store.listItems(customerId, status);
  });
  ipcMain.handle(channels.itemsCreate, (_e, payload: unknown) => {
    const { customerId, count, input } = schemas.itemsCreate.parse(payload);
    return store.createItems(customerId, count, input);
  });
  ipcMain.handle(channels.itemsUpdate, (_e, payload: unknown) => {
    const { id, patch } = schemas.itemsUpdate.parse(payload);
    return store.updateItem(id, patch);
  });
  ipcMain.handle(channels.itemsDelete, (_e, id: unknown) => { store.deleteItem(schemas.id.parse(id)); });
  ipcMain.handle(channels.itemsSell, (_e, payload: unknown) => {
    const parsed = schemas.itemsSell.parse(typeof payload === 'number' ? { id: payload } : payload);
    return store.markSold(parsed.id, parsed.soldAt, parsed.paymentAccountId);
  });
  ipcMain.handle(channels.itemsUndoSale, (_e, id: unknown) => store.undoSale(schemas.id.parse(id)));

  ipcMain.handle(channels.payoutsPreview, (_e, itemIds: unknown) => store.previewPayout(schemas.itemIds.parse(itemIds)));
  ipcMain.handle(channels.payoutsCreate, (_e, payload: unknown) => {
    const { customerId, itemIds, paidAt, note, paymentAccountId } = schemas.payoutsCreate.parse(payload);
    return store.createPayout(customerId, itemIds, paidAt, note, paymentAccountId);
  });
  ipcMain.handle(channels.payoutsUndo, (_e, id: unknown) => store.undoPayout(schemas.id.parse(id)));
  ipcMain.handle(channels.payoutsList, (_e, customerId?: unknown) => store.listPayouts(customerId === undefined ? undefined : schemas.payoutsList.parse(customerId)));

  ipcMain.handle(channels.reportOverview, (_e, date?: unknown) => store.reportOverview(date === undefined ? undefined : schemas.reportOverview.parse(date)));

  ipcMain.handle(channels.accountsList, () => store.listAccounts());
  ipcMain.handle(channels.accountsCreate, (_e, input: unknown) => store.createAccount(schemas.accountsCreate.parse(input)));
  ipcMain.handle(channels.accountsUpdate, (_e, payload: unknown) => {
    const { id, patch } = schemas.accountsUpdate.parse(payload);
    return store.updateAccount(id, patch);
  });
  ipcMain.handle(channels.accountsDelete, (_e, id: unknown) => { store.deleteAccount(schemas.id.parse(id)); });
  ipcMain.handle(channels.accountsBalances, (_e, opts?: unknown) => store.getAccountBalances(schemas.accountsBalances.parse(opts)));

  ipcMain.handle(channels.bookingConfigGet, () => store.getBookingAccounts());
  ipcMain.handle(channels.bookingConfigUpdate, (_e, input: unknown) => store.updateBookingAccounts(schemas.bookingConfigUpdate.parse(input)));

  ipcMain.handle(channels.journalList, (_e, filter?: unknown) => store.listJournalEntries(schemas.journalFilter.parse(filter)));
  ipcMain.handle(channels.journalCreate, (_e, input: unknown) => store.createJournalEntry(schemas.journalCreate.parse(input)));
  ipcMain.handle(channels.journalStorno, (_e, payload: unknown) => {
    const { entryId, entryDate } = schemas.journalStorno.parse(payload);
    return store.stornoJournalEntry(entryId, entryDate);
  });
  ipcMain.handle(channels.journalStatement, (_e, payload: unknown) => {
    const { accountId, from, to } = schemas.journalStatement.parse(payload);
    return store.getAccountStatement(accountId, { from, to });
  });
  ipcMain.handle(channels.journalOpeningStatus, () => store.getOpeningStatus());
  ipcMain.handle(channels.journalOpeningCreate, (_e, payload?: unknown) => {
    const parsed = schemas.journalOpeningCreate.parse(payload);
    return store.createOpeningEntry(parsed?.entryDate);
  });
  ipcMain.handle(channels.journalClosingStatus, (_e, payload?: unknown) => {
    const parsed = schemas.journalClosingStatus.parse(payload);
    return store.getClosingStatus(parsed?.cutoffDate);
  });
  ipcMain.handle(channels.journalClosingCreate, (_e, payload?: unknown) => {
    const parsed = schemas.journalClosingCreate.parse(payload);
    return store.createClosingEntry(parsed?.cutoffDate, parsed?.profitCarryforwardAccountId);
  });
  ipcMain.handle(channels.writeoffsList, () => store.listOpenCustomerCredits());
  ipcMain.handle(channels.writeoffsCreate, (_e, payload: unknown) => {
    const parsed = schemas.writeoffsCreate.parse(payload);
    return store.writeOffOpenCredits(
      { all: parsed.all, itemIds: parsed.itemIds },
      parsed.writtenOffAt,
      parsed.accountId,
      parsed.note
    );
  });
}
