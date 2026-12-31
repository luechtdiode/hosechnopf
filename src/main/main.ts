import { app, BrowserWindow, dialog, Menu, type MenuItemConstructorOptions } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDatabase, type Database } from '../db/database.js';
import { Store } from '../db/repository.js';
import type { DbInfo } from '../shared/types.js';
import { registerIpc } from './ipc.js';
import { DEV_SAMPLE_FILENAME, isDevSampleFile, resolveStartupDbDecision } from './dbSelection.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

type DbState = { db: Database; store: Store; file: string };
let state: DbState | null = null;

function settingsFile(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

function readLastDbPath(): string | null {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) as { lastDbPath?: unknown };
    return typeof raw.lastDbPath === 'string' && raw.lastDbPath.trim() ? raw.lastDbPath : null;
  } catch {
    return null;
  }
}

function writeLastDbPath(file: string): void {
  if (!app.isPackaged) return;
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify({ lastDbPath: file }, null, 2), 'utf8');
}

function defaultDevDbPath(): string {
  return path.resolve(__dirname, '../../../db', DEV_SAMPLE_FILENAME);
}

export function getStore(): Store {
  if (!state) throw new Error('Keine Datenbank geöffnet. Bitte eine Datenbank öffnen oder neu anlegen.');
  return state.store;
}

export function getDbInfo(): DbInfo | null {
  if (!state) return null;
  return { file: state.file, name: path.basename(state.file), isDevSample: isDevSampleFile(state.file) };
}

function closeCurrentDb(): void {
  if (!state) return;
  try { state.db.close(); } catch { /* ignore */ }
  state = null;
}

export function openDbFile(file: string): DbInfo {
  const resolved = path.resolve(file);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const nextDb = openDatabase(resolved);
  const previous = state;
  state = { db: nextDb, store: new Store(nextDb), file: resolved };
  if (previous) {
    try { previous.db.close(); } catch { /* ignore */ }
  }
  writeLastDbPath(resolved);
  return getDbInfo()!;
}

export function createNewDbFile(file: string): DbInfo {
  const resolved = path.resolve(file);
  if (fs.existsSync(resolved)) {
    throw new Error(`Datei existiert bereits: ${resolved}`);
  }
  return openDbFile(resolved);
}

function reloadWindows(): void {
  for (const win of BrowserWindow.getAllWindows()) win.webContents.reload();
}

async function promptChooseDb(owner?: BrowserWindow): Promise<'open' | 'new' | 'quit'> {
  const options = {
    type: 'question' as const,
    title: 'Datenbank wählen',
    message: 'Datenbank wählen',
    detail: 'Öffnen Sie eine bestehende Hosechnopf-Datenbank (.sqlite) oder legen Sie eine neue leere Datenbank an. Es wird kein Testbestand automatisch geöffnet.',
    buttons: ['Bestehende öffnen…', 'Neue anlegen…', 'Beenden'],
    defaultId: 0,
    cancelId: 2,
    noLink: true
  };
  const res = owner ? await dialog.showMessageBox(owner, options) : await dialog.showMessageBox(options);
  if (res.response === 0) return 'open';
  if (res.response === 1) return 'new';
  return 'quit';
}

export async function chooseDbWithDialog(owner?: BrowserWindow): Promise<'open' | 'new' | 'quit' | 'opened' | 'created' | 'cancelled'> {
  const choice = await promptChooseDb(owner);
  if (choice === 'open') return (await showOpenDbDialog(owner)).opened ? 'opened' : 'cancelled';
  if (choice === 'new') return (await showNewDbDialog(owner)).created ? 'created' : 'cancelled';
  return 'quit';
}

function formatDbFsError(e: unknown, file: string): string {
  const err = e as NodeJS.ErrnoException;
  const code = typeof err?.code === 'string' ? err.code : '';
  const base = `${err?.message ?? String(e)}\n\nPfad: ${file}`;
  const permission = code === 'EACCES' || code === 'EPERM';
  if (!permission) return base;

  const winHint = process.platform === 'win32'
    ? [
        '',
        'Mögliche Ursache unter Windows: Der „Kontrollierte Ordnerzugriff" (Windows-Sicherheit / Ransomware-Schutz) blockiert den Zugriff auf geschützte Ordner wie „Dokumente".',
        'Lösung: Wählen Sie einen anderen Speicherort (z. B. einen eigenen Ordner wie C:\\Hosechnopf oder den Downloads-Ordner) oder erlauben Sie Hosechnopf unter „Windows-Sicherheit → Viren- & Bedrohungsschutz → Ransomware-Schutz → Zugriff durch kontrollierte Ordner zulassen".'
      ].join('\n')
    : [
        '',
        'Mögliche Ursache: Keine Schreibberechtigung für diesen Ordner. Wählen Sie einen Ordner, für den Ihr Benutzerkonto Schreibrechte hat.'
      ].join('\n');
  return base + winHint;
}

function isPermissionFsError(e: unknown): boolean {
  const code = (e as NodeJS.ErrnoException)?.code;
  return code === 'EACCES' || code === 'EPERM';
}

function canWriteInDir(dir: string): boolean {
  try {
    if (!dir) return false;
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.hosechnopf-write-test-${process.pid}-${Date.now()}.tmp`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

function defaultDbDir(): string {
  const candidates = [
    app.getPath('documents'),
    path.join(app.getPath('home'), 'Documents'),
    app.getPath('downloads'),
    app.getPath('home'),
    path.join(app.getPath('userData'), 'datenbanken')
  ];
  for (const dir of candidates) {
    if (canWriteInDir(dir)) return dir;
  }
  return app.getPath('userData');
}

export async function showOpenDbDialog(owner?: BrowserWindow): Promise<{ opened: boolean; file?: string }> {
  const opts = {
    title: 'Datenbank öffnen',
    defaultPath: defaultDbDir(),
    properties: ['openFile' as const, 'createDirectory' as const],
    filters: [
      { name: 'SQLite Datenbank', extensions: ['sqlite', 'db'] },
      { name: 'Alle Dateien', extensions: ['*'] }
    ]
  };
  const w = owner ?? BrowserWindow.getFocusedWindow() ?? undefined;
  const res = w ? await dialog.showOpenDialog(w, opts) : await dialog.showOpenDialog(opts);
  if (res.canceled || !res.filePaths[0]) return { opened: false };
  try {
    openDbFile(res.filePaths[0]);
  } catch (e) {
    dialog.showErrorBox('Datenbank konnte nicht geöffnet werden', formatDbFsError(e, res.filePaths[0]));
    if (isPermissionFsError(e)) {
      return showOpenDbDialog(owner);
    }
    return { opened: false };
  }
  return { opened: true, file: res.filePaths[0] };
}

export async function showNewDbDialog(owner?: BrowserWindow): Promise<{ created: boolean; file?: string }> {
  const opts = {
    title: 'Neue Datenbank anlegen',
    defaultPath: path.join(defaultDbDir(), 'hosechnopf.sqlite'),
    filters: [{ name: 'SQLite Datenbank', extensions: ['sqlite'] }]
  };
  const w = owner ?? BrowserWindow.getFocusedWindow() ?? undefined;
  const res = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts);
  if (res.canceled || !res.filePath) return { created: false };
  const target = res.filePath.endsWith('.sqlite') ? res.filePath : `${res.filePath}.sqlite`;
  try {
    if (fs.existsSync(target)) {
      const owOpts = {
        type: 'warning' as const,
        title: 'Datei existiert bereits',
        message: 'Diese Datei existiert bereits. Vorhandene Datenbank öffnen?',
        detail: target,
        buttons: ['Öffnen', 'Abbrechen'],
        defaultId: 0,
        cancelId: 1,
        noLink: true
      };
      const ow = w ? await dialog.showMessageBox(w, owOpts) : await dialog.showMessageBox(owOpts);
      if (ow.response !== 0) return { created: false };
      openDbFile(target);
    } else {
      createNewDbFile(target);
    }
  } catch (e) {
    dialog.showErrorBox('Datenbank konnte nicht angelegt werden', formatDbFsError(e, target));
    if (isPermissionFsError(e)) {
      return showNewDbDialog(owner);
    }
    return { created: false };
  }
  return { created: true, file: target };
}

function buildMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'Datei',
      submenu: [
        {
          label: 'Datenbank öffnen…',
          accelerator: 'CmdOrCtrl+O',
          click: async () => {
            const r = await showOpenDbDialog();
            if (r.opened) reloadWindows();
          }
        },
        {
          label: 'Neue Datenbank anlegen…',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: async () => {
            const r = await showNewDbDialog();
            if (r.created) reloadWindows();
          }
        },
        ...(process.platform === 'darwin' ? [] : [{ type: 'separator' as const }, { role: 'quit' as const }])
      ]
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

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
          const db = await window.hosechnopf.db.info();
          if (!db) return { db: null };
          const customers = await window.hosechnopf.customers.list();
          const accounts = await window.hosechnopf.accounts.list();
          const journal = await window.hosechnopf.journal.list();
          const booking = await window.hosechnopf.booking.getConfig();
          const overview = await window.hosechnopf.report.overview();
          const openCredits = await window.hosechnopf.writeoffs.list();
          const creditsSum = openCredits.reduce((s, g) => s + g.totalShareCents, 0);
          const closingStatus = await window.hosechnopf.journal.closingStatus();
          return { db, customers: customers.length, accounts: accounts.length, journal: journal.length, bookingCashAccountId: booking.cashAccountId, writeOffAccountId: booking.writeOffAccountId, profitCarryforwardAccountId: booking.profitCarryforwardAccountId, openCreditExactCents: overview.openCreditExactCents, openCreditsGroups: openCredits.length, openCreditsSumMatches: creditsSum === overview.openCreditExactCents, closingStatus, title: document.title };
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

async function ensureDbOnStartup(): Promise<boolean> {
  const decision = resolveStartupDbDecision({
    isPackaged: app.isPackaged,
    envDb: process.env.HOSECHNOPF_DB,
    devSamplePath: defaultDevDbPath(),
    lastDbPath: readLastDbPath(),
    lastDbExists: (f) => fs.existsSync(f)
  });
  if (decision.kind === 'open') {
    try {
      openDbFile(decision.file);
      return true;
    } catch (e) {
      dialog.showErrorBox('Datenbank konnte nicht geöffnet werden', `${(e as Error).message}\n\nPfad: ${decision.file}`);
    }
  }

  // Packaged first run (or missing/invalid stored DB): explicit user choice, never auto-open testbestand.
  while (!state) {
    const outcome = await chooseDbWithDialog();
    if (outcome === 'opened' || outcome === 'created') return true;
    if (outcome === 'quit') return false;
  }
  return true;
}

app.whenReady().then(async () => {
  buildMenu();
  registerIpc(getStore, { getDbInfo, showOpenDbDialog, showNewDbDialog });
  const ready = await ensureDbOnStartup();
  if (!ready || !state) {
    app.quit();
    return;
  }
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('before-quit', () => {
  closeCurrentDb();
});

app.on('window-all-closed', () => {
  closeCurrentDb();
  app.quit();
});
