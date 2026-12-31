import { createRequire } from 'node:module';
import type { DatabaseSync as DatabaseSyncType, StatementSync as StatementSyncType } from 'node:sqlite';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
import { INDEXES_SQL, TABLES_SQL } from './schema.js';
import { runMigrations, seedDefaultBookingAccounts } from './migrations.js';

export type Row = Record<string, unknown>;

interface Statement {
  run(...args: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...args: unknown[]): Row | undefined;
  all(...args: unknown[]): Row[];
}

export interface Database {
  exec(sql: string): void;
  pragma(sql: string): void;
  prepare(sql: string): Statement;
  transaction<T extends (...args: any[]) => any>(fn: T): T;
  close(): void;
}

function namedKeys(sql: string): string[] | null {
  const matches = [...sql.matchAll(/[@:$]([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
  return matches.length > 0 ? [...new Set(matches)] : null;
}

function adaptStatement(stmt: StatementSyncType, sql: string): Statement {
  const keys = namedKeys(sql);
  const mapArgs = (args: unknown[]) => {
    if (args.length === 1 && keys && args[0] !== null && typeof args[0] === 'object' && !Array.isArray(args[0])) {
      const obj = args[0] as Record<string, unknown>;
      const filtered: Record<string, unknown> = {};
      for (const k of keys) filtered[k] = obj[k];
      return [filtered];
    }
    return args;
  };
  return {
    run: (...args) => stmt.run(...(mapArgs(args) as never[])) as { changes: number | bigint; lastInsertRowid: number | bigint },
    get: (...args) => stmt.get(...(mapArgs(args) as never[])) as Row | undefined,
    all: (...args) => stmt.all(...(mapArgs(args) as never[])) as Row[]
  };
}

export function openDatabase(filename: string): Database {
  const raw: DatabaseSyncType = new DatabaseSync(filename);
  let txDepth = 0;
  const db: Database = {
    exec: (sql) => raw.exec(sql),
    pragma: (sql) => raw.exec(`PRAGMA ${sql}`),
    prepare: (sql) => adaptStatement(raw.prepare(sql), sql),
    transaction: (fn) => ((...args: unknown[]) => {
      if (txDepth > 0) return (fn as (...a: unknown[]) => unknown)(...args);
      txDepth++;
      raw.exec('BEGIN IMMEDIATE');
      try {
        const result = (fn as (...a: unknown[]) => unknown)(...args);
        raw.exec('COMMIT');
        return result;
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      } finally {
        txDepth--;
      }
    }) as never,
    close: () => raw.close()
  };
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  runMigrations(db);
  db.exec(TABLES_SQL);
  db.exec(INDEXES_SQL);
  seedDefaultBookingAccounts(db);
  return db;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
