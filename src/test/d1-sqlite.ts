import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

type BoundValue = SQLInputValue;

function makeD1Meta(changes: number, lastRowId: number | bigint) {
  return {
    duration: 0,
    size_after: 0,
    rows_read: 0,
    rows_written: changes,
    last_row_id: Number(lastRowId),
    changed_db: changes > 0,
    changes,
  };
}

class SqliteD1PreparedStatement {
  private readonly db: DatabaseSync;
  private readonly query: string;
  private readonly params: BoundValue[];

  constructor(db: DatabaseSync, query: string, params: BoundValue[] = []) {
    this.db = db;
    this.query = query;
    this.params = params;
  }

  bind(...values: unknown[]) {
    const normalized = values.map((v) => (v === undefined ? null : (v as BoundValue)));
    return new SqliteD1PreparedStatement(this.db, this.query, normalized);
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.query);
    const row = stmt.get(...this.params) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName !== undefined) {
      return (row[colName] as T) ?? null;
    }
    return row as T;
  }

  async run<T = Record<string, unknown>>() {
    const stmt = this.db.prepare(this.query);
    const info = stmt.run(...this.params);
    return {
      success: true as const,
      meta: makeD1Meta(Number(info.changes), info.lastInsertRowid),
      results: [] as T[],
    };
  }

  async all<T = Record<string, unknown>>() {
    const stmt = this.db.prepare(this.query);
    const rows = stmt.all(...this.params) as T[];
    return {
      success: true as const,
      meta: makeD1Meta(0, 0),
      results: rows,
    };
  }

  async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]> {
    const stmt = this.db.prepare(this.query);
    stmt.setReturnArrays(true);
    const rows = stmt.all(...this.params) as unknown as unknown[][];
    if (options?.columnNames) {
      const columnNames = stmt.columns().map((col) => col.name);
      return [columnNames, ...rows] as unknown as T[];
    }
    return rows as unknown as T[];
  }
}

export interface InMemoryD1Context {
  sqlite: DatabaseSync;
  d1: D1Database;
}

/**
 * Creates an in-memory SQLite database wrapped in a Cloudflare D1-compatible interface for Vitest.
 */
export function createInMemoryD1(): InMemoryD1Context {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");

  const d1 = {
    prepare(query: string) {
      return new SqliteD1PreparedStatement(sqlite, query) as unknown as D1PreparedStatement;
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]) {
      sqlite.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) {
          results.push(await statement.all<T>());
        }
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        if (sqlite.isTransaction) {
          sqlite.exec("ROLLBACK");
        }
        throw error;
      }
    },
    async exec(query: string) {
      sqlite.exec(query);
      return { count: 1, duration: 0 };
    },
    async dump() {
      return new ArrayBuffer(0);
    },
    withSession() {
      return this as unknown as D1DatabaseSession;
    },
  } as unknown as D1Database;

  return { sqlite, d1 };
}

/**
 * Applies all Drizzle-generated SQL migration files in `migrationsDir` in lexical order.
 */
export function applyDrizzleMigrations(sqlite: DatabaseSync, migrationsDir: string) {
  const sqlFiles = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort();

  for (const file of sqlFiles) {
    const rawSql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    const statements = rawSql
      .split("--> statement-breakpoint")
      .map((chunk) => chunk.trim())
      .filter(Boolean);
    for (const statement of statements) {
      sqlite.exec(statement);
    }
  }
}
