const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('hosechnopf', {
  db: {
    info: () => ipcRenderer.invoke('db:info'),
    open: () => ipcRenderer.invoke('db:open'),
    newFile: () => ipcRenderer.invoke('db:new')
  },
  customers: {
    list: (search) => ipcRenderer.invoke('customers:list', search),
    create: (input) => ipcRenderer.invoke('customers:create', input),
    update: (id, patch) => ipcRenderer.invoke('customers:update', { id, patch }),
    remove: (id) => ipcRenderer.invoke('customers:delete', id)
  },
  items: {
    list: (customerId, status) => ipcRenderer.invoke('items:list', { customerId, status }),
    create: (customerId, count, input) => ipcRenderer.invoke('items:create', { customerId, count, input }),
    update: (id, patch) => ipcRenderer.invoke('items:update', { id, patch }),
    remove: (id) => ipcRenderer.invoke('items:delete', id),
    sell: (id, soldAt, paymentAccountId) => ipcRenderer.invoke('items:sell', { id, soldAt, paymentAccountId }),
    undoSale: (id) => ipcRenderer.invoke('items:undoSale', id)
  },
  payouts: {
    preview: (itemIds) => ipcRenderer.invoke('payouts:preview', itemIds),
    create: (customerId, itemIds, paidAt, note, paymentAccountId) => ipcRenderer.invoke('payouts:create', { customerId, itemIds, paidAt, note, paymentAccountId }),
    undo: (payoutId) => ipcRenderer.invoke('payouts:undo', payoutId),
    list: (customerId) => ipcRenderer.invoke('payouts:list', customerId),
    export: (payoutId, format) => ipcRenderer.invoke('payouts:export', { payoutId, format })
  },
  report: {
    overview: (date) => ipcRenderer.invoke('report:overview', date)
  },
  accounts: {
    list: () => ipcRenderer.invoke('accounts:list'),
    create: (input) => ipcRenderer.invoke('accounts:create', input),
    update: (id, patch) => ipcRenderer.invoke('accounts:update', { id, patch }),
    remove: (id) => ipcRenderer.invoke('accounts:delete', id),
    balances: (opts) => ipcRenderer.invoke('accounts:balances', opts)
  },
  booking: {
    getConfig: () => ipcRenderer.invoke('bookkeeping:config:get'),
    updateConfig: (patch) => ipcRenderer.invoke('bookkeeping:config:update', patch)
  },
  journal: {
    list: (filter) => ipcRenderer.invoke('journal:list', filter),
    create: (input) => ipcRenderer.invoke('journal:create', input),
    storno: (entryId, entryDate) => ipcRenderer.invoke('journal:storno', { entryId, entryDate }),
    statement: (accountId, opts) => ipcRenderer.invoke('journal:statement', { accountId, ...(opts ?? {}) }),
    openingStatus: () => ipcRenderer.invoke('journal:opening:status'),
    createOpening: (entryDate) => ipcRenderer.invoke('journal:opening:create', { entryDate }),
    closingStatus: (cutoffDate) => ipcRenderer.invoke('journal:closing:status', { cutoffDate }),
    createClosing: (cutoffDate, profitCarryforwardAccountId) => ipcRenderer.invoke('journal:closing:create', { cutoffDate, profitCarryforwardAccountId })
  },
  writeoffs: {
    list: () => ipcRenderer.invoke('writeoffs:list'),
    create: (input) => ipcRenderer.invoke('writeoffs:create', input)
  }
});
