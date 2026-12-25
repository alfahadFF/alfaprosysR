import fs from 'node:fs';
import { createRequire } from 'node:module';

export type SqlParam = null | number | bigint | string | Uint8Array;

interface RawStatement {
  get: (...params: SqlParam[]) => unknown;
  all: (...params: SqlParam[]) => unknown[];
  run: (...params: SqlParam[]) => { changes: number | bigint; lastInsertRowid: number | bigint };
}

interface RawDatabase {
  exec: (sql: string) => void;
  prepare: (sql: string) => RawStatement;
  close: () => void;
}

interface NodeSqliteModule {
  DatabaseSync: new (path: string) => RawDatabase;
  backup?: (db: RawDatabase, path: string) => Promise<number>;
}

const requireFn = typeof require === 'function' ? require : createRequire(import.meta.url);

function loadNodeSqlite(): NodeSqliteModule {
  return requireFn('node:sqlite') as NodeSqliteModule;
}

function normalizeParam(value: unknown): SqlParam {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'bigint' || typeof value === 'string') return value;
  if (value instanceof Uint8Array) return value;
  return String(value);
}

function normalizeArgs(args: unknown[]): SqlParam[] {
  return args.map(normalizeParam);
}

export interface CompatStatement {
  get: (...args: unknown[]) => unknown;
  all: (...args: unknown[]) => unknown[];
  run: (...args: unknown[]) => { changes: number; lastInsertRowid: number | bigint };
}

export interface CompatDatabase {
  exec: (sql: string) => void;
  prepare: (sql: string) => CompatStatement;
  pragma: (statement: string, options?: { simple?: boolean }) => unknown;
  transaction: <T extends (...args: unknown[]) => unknown>(fn: T) => T;
  backup: (destinationPath: string) => Promise<void>;
  close: () => void;
}

/**
 * Drop-in synchronous SQLite adapter backed by Node.js built-in `node:sqlite` (Node 22.5+ / Node 24+).
 * Eliminates the native C++ `better-sqlite3` addon so the bundled server runs anywhere with only `node.exe`.
 */
export function openDatabase(dbPath: string): CompatDatabase {
  const sqliteMod = loadNodeSqlite();
  const raw = new sqliteMod.DatabaseSync(dbPath);
  let txDepth = 0;

  const prepare = (sql: string): CompatStatement => {
    const stmt = raw.prepare(sql);
    return {
      get: (...args: unknown[]) => stmt.get(...normalizeArgs(args)),
      all: (...args: unknown[]) => stmt.all(...normalizeArgs(args)),
      run: (...args: unknown[]) => {
        const res = stmt.run(...normalizeArgs(args));
        return { changes: Number(res.changes), lastInsertRowid: res.lastInsertRowid };
      },
    };
  };

  const pragma = (statement: string, options?: { simple?: boolean }): unknown => {
    const trimmed = statement.trim().replace(/;+$/, '');
    const stmt = raw.prepare(`PRAGMA ${trimmed}`);
    if (options?.simple) {
      const row = stmt.get() as Record<string, unknown> | undefined;
      if (!row) return undefined;
      const keys = Object.keys(row);
      return keys.length > 0 ? row[keys[0]] : undefined;
    }
    return stmt.all();
  };

  const transaction = <T extends (...args: unknown[]) => unknown>(fn: T): T => {
    const wrapped = (...args: unknown[]) => {
      const isRoot = txDepth === 0;
      const savepointName = `sp_${txDepth}`;
      txDepth += 1;
      raw.exec(isRoot ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepointName}`);
      try {
        const result = fn(...args);
        raw.exec(isRoot ? 'COMMIT' : `RELEASE SAVEPOINT ${savepointName}`);
        return result;
      } catch (err) {
        try {
          raw.exec(isRoot ? 'ROLLBACK' : `ROLLBACK TO SAVEPOINT ${savepointName}`);
          if (!isRoot) raw.exec(`RELEASE SAVEPOINT ${savepointName}`);
        } catch {
          // ignore rollback error
        }
        throw err;
      } finally {
        txDepth -= 1;
      }
    };
    return wrapped as T;
  };

  const backup = async (destinationPath: string): Promise<void> => {
    if (typeof sqliteMod.backup === 'function') {
      await sqliteMod.backup(raw, destinationPath);
      return;
    }
    // Portable fallback using SQLite VACUUM INTO (requires non-existing target file)
    if (fs.existsSync(destinationPath)) fs.unlinkSync(destinationPath);
    const escaped = destinationPath.replace(/'/g, "''");
    raw.exec(`VACUUM INTO '${escaped}'`);
  };

  return {
    exec: (sql: string) => raw.exec(sql),
    prepare,
    pragma,
    transaction,
    backup,
    close: () => raw.close(),
  };
}
