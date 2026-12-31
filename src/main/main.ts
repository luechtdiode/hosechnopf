import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../db/database.js';
import { Store } from '../db/repository.js';
import { registerIpc } from './ipc.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveDbFile(): string {
  if (process.env.HOSECHNOPF_DB) return process.env.HOSECHNOPF_DB;
  const target = path.join(app.getPath('userData'), 'hosechnopf.sqlite');
  if (!fs.existsSync(target)) {
    const seed = path.resolve(__dirname, '../../../hosechnopf.sqlite');
    if (fs.existsSync(seed)) fs.copyFileSync(seed, target);
  }
  return target;
}

const db = openDatabase(resolveDbFile());
const store = new Store(db);
registerIpc(store);

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.webContents.on('did-fail-load', (_ev, code, desc) => {
    console.error('DID_FAIL_LOAD', code, desc);
    if (process.env.HOSECHNOPF_SMOKE_TEST) app.exit(2);
  });
  win.webContents.on('did-finish-load', async () => {
    if (process.env.HOSECHNOPF_SMOKE_TEST) {
      try {
        const result = await win.webContents.executeJavaScript(`(async () => {
          const customers = await window.hosechnopf.customers.list();
          const accounts = await window.hosechnopf.accounts.list();
          const journal = await window.hosechnopf.journal.list();
          const booking = await window.hosechnopf.booking.getConfig();
          const overview = await window.hosechnopf.report.overview();
          const openCredits = await window.hosechnopf.writeoffs.list();
          const creditsSum = openCredits.reduce((s, g) => s + g.totalShareCents, 0);
          const closingStatus = await window.hosechnopf.journal.closingStatus();
          return { customers: customers.length, accounts: accounts.length, journal: journal.length, bookingCashAccountId: booking.cashAccountId, writeOffAccountId: booking.writeOffAccountId, profitCarryforwardAccountId: booking.profitCarryforwardAccountId, openCreditExactCents: overview.openCreditExactCents, openCreditsGroups: openCredits.length, openCreditsSumMatches: creditsSum === overview.openCreditExactCents, closingStatus, title: document.title };
        })()`);
        console.log('SMOKE_RESULT ' + JSON.stringify(result));
        app.exit(0);
      } catch (e) {
        console.error('SMOKE_ERR', e);
        app.exit(1);
      }
    }
  });
  const devUrl = process.env.HOSECHNOPF_DEV_URL;
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.resolve(__dirname, '../../../app/dist/app/browser/index.html'));
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => {
  db.close();
  if (process.platform !== 'darwin') app.quit();
});
