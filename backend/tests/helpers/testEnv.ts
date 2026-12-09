import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import type { Env } from '../../src/types';
import { resetRateLimitsForTests } from '../../src/middleware/rateLimit';

const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire('node:sqlite') as {
  DatabaseSync: new (path: string) => {
    exec(sql: string): void;
    prepare(sql: string): { get(...args: unknown[]): unknown; all(...args: unknown[]): unknown[]; run(...args: unknown[]): unknown };
    function(name: string, fn: (...args: any[]) => any): void;
  };
};
type DatabaseSyncInstance = InstanceType<typeof DatabaseSync>;

class SqliteD1PreparedStatement {
  private bindings: unknown[] = [];

  constructor(private db: DatabaseSyncInstance, private sql: string) {}

  bind(...values: unknown[]) {
    this.bindings = values.map((v) => (v === undefined ? null : v));
    return this;
  }

  async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    const row = stmt.get(...(this.bindings as never[])) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (colName) return (row[colName] as T) ?? null;
    return row as T;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean }> {
    const stmt = this.db.prepare(this.sql);
    const rows = stmt.all(...(this.bindings as never[])) as T[];
    return { results: rows, success: true };
  }

  async run(): Promise<{ success: boolean; meta: { changes: number } }> {
    const stmt = this.db.prepare(this.sql);
    const info = stmt.run(...(this.bindings as never[])) as { changes?: number };
    return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
  }
}

class SqliteD1Adapter {
  public readonly db: DatabaseSyncInstance;

  constructor() {
    this.db = new DatabaseSync(':memory:');
    // Register LOG function if SQLite build lacks math functions
    this.db.function('LOG', (x: number) => Math.log(Number(x)));
  }

  prepare(sql: string) {
    return new SqliteD1PreparedStatement(this.db, sql);
  }

  exec(sql: string) {
    this.db.exec(sql);
  }
}

class InMemoryR2Bucket {
  private store = new Map<string, { body: Uint8Array; httpMetadata?: Record<string, string> }>();

  async put(key: string, value: ArrayBuffer | Uint8Array | string, options?: { httpMetadata?: Record<string, string> }) {
    const bytes =
      value instanceof Uint8Array
        ? value
        : typeof value === 'string'
          ? new TextEncoder().encode(value)
          : new Uint8Array(value);
    this.store.set(key, { body: bytes, httpMetadata: options?.httpMetadata });
    return { key, size: bytes.byteLength };
  }

  async get(key: string) {
    const item = this.store.get(key);
    if (!item) return null;
    return {
      key,
      body: item.body,
      size: item.body.byteLength,
      writeHttpMetadata(headers: Headers) {
        if (item.httpMetadata?.contentType) {
          headers.set('Content-Type', item.httpMetadata.contentType);
        }
      },
    };
  }
}

export function createTestEnv(overrides: Partial<Env> = {}): Env {
  resetRateLimitsForTests();
  const d1 = new SqliteD1Adapter();
  const migDir = path.resolve(__dirname, '../../migrations');
  const sql1 = fs.readFileSync(path.join(migDir, '0001_initial_schema.sql'), 'utf-8');
  const sql2 = fs.readFileSync(path.join(migDir, '0002_seed_bucaramanga_locations.sql'), 'utf-8');
  d1.exec(sql1);
  d1.exec(sql2);

  return {
    DB: d1 as unknown as D1Database,
    MEDIA: new InMemoryR2Bucket() as unknown as R2Bucket,
    ENVIRONMENT: 'test',
    API_VERSION: '1.0.0',
    MEDIA_STORAGE_MODE: 'r2',
    ADMIN_BOOTSTRAP_USERNAME: 'miguelitodiaz169',
    ADMIN_BOOTSTRAP_SECRET: 'super-secret-bootstrap-2026!',
    CORS_ORIGINS: '*',
    JWT_SECRET: 'test-jwt-secret-must-be-long-and-random-123456',
    ANON_SALT: 'test-anonymity-hmac-salt-987654',
    ANALYTICS_SALT: 'test-analytics-salt-555555',
    ...overrides,
  };
}
