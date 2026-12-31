export const TABLES_SQL = `
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  customer_number INTEGER NOT NULL UNIQUE,
  last_name TEXT NOT NULL DEFAULT '',
  first_name TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  commission_pct REAL NOT NULL DEFAULT 30 CHECK (commission_pct >= 0 AND commission_pct <= 100),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payouts (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  paid_at TEXT NOT NULL,
  total_sale_cents INTEGER NOT NULL,
  amount_exact_cents INTEGER NOT NULL,
  amount_paid_cents INTEGER NOT NULL,
  rounding_delta_cents INTEGER NOT NULL,
  item_count INTEGER NOT NULL,
  note TEXT,
  import_key TEXT
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  product_type TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  size TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  commission_pct REAL NOT NULL CHECK (commission_pct >= 0 AND commission_pct <= 100),
  received_at TEXT,
  sold_at TEXT,
  settled_payout_id INTEGER REFERENCES payouts(id),
  written_off_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  account_type TEXT NOT NULL DEFAULT '',
  account_class TEXT NOT NULL DEFAULT 'aktiv' CHECK (account_class IN ('aktiv','passiv','aufwand','ertrag')),
  is_group INTEGER NOT NULL DEFAULT 0,
  parent_id INTEGER REFERENCES accounts(id),
  opening_balance_cents INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_date TEXT NOT NULL,
  text TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual','sale','payout','opening','storno','mdb_import','adjustment','writeoff','closing')),
  source_id INTEGER,
  storno_of_id INTEGER REFERENCES journal_entries(id),
  legacy_id INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS journal_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  side TEXT NOT NULL CHECK (side IN ('debit','credit')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0)
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

export const INDEXES_SQL = `
CREATE INDEX IF NOT EXISTS idx_items_customer ON items(customer_id);
CREATE INDEX IF NOT EXISTS idx_items_open_sale ON items(customer_id, sold_at) WHERE settled_payout_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_items_sold_at ON items(sold_at);
CREATE INDEX IF NOT EXISTS idx_payouts_customer_paid ON payouts(customer_id, paid_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payouts_import_key ON payouts(import_key) WHERE import_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journal_date ON journal_entries(entry_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_legacy_id ON journal_entries(legacy_id) WHERE legacy_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journal_source ON journal_entries(source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_journal_storno_of ON journal_entries(storno_of_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_entry ON journal_lines(entry_id);
CREATE INDEX IF NOT EXISTS idx_journal_lines_account ON journal_lines(account_id);
`;

export const SCHEMA_SQL = TABLES_SQL;
