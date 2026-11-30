import fs from 'node:fs';
import path from 'node:path';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { PGlite } from '@electric-sql/pglite';

export interface DbClient {
  query<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}

let pgPool: Pool | null = null;
let pgliteInstance: PGlite | null = null;

function isUsingExternalPostgres(): boolean {
  return Boolean(process.env.DATABASE_URL && process.env.DATABASE_URL.trim().length > 0);
}

async function getPglite(): Promise<PGlite> {
  if (!pgliteInstance) {
    const dataDir = process.env.PGLITE_DATA_DIR || path.resolve(process.cwd(), 'data/medicore-pg');
    if (dataDir !== 'memory://') {
      fs.mkdirSync(path.dirname(dataDir), { recursive: true });
    }
    pgliteInstance = new PGlite(dataDir);
    await pgliteInstance.waitReady;
  }
  return pgliteInstance;
}

function getPool(): Pool {
  if (!pgPool) {
    pgPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 15,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    });
  }
  return pgPool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<QueryResult<T>> {
  if (isUsingExternalPostgres()) {
    return getPool().query<T>(text, params);
  }
  const db = await getPglite();
  const res = await db.query<T>(text, params);
  return {
    rows: res.rows,
    rowCount: res.affectedRows ?? res.rows.length,
    command: '',
    oid: 0,
    fields: [],
  };
}

export async function execSql(sql: string): Promise<void> {
  if (isUsingExternalPostgres()) {
    await getPool().query(sql);
    return;
  }
  const db = await getPglite();
  await db.exec(sql);
}

export async function withTransaction<T>(fn: (client: DbClient) => Promise<T>): Promise<T> {
  if (isUsingExternalPostgres()) {
    const client: PoolClient = await getPool().connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  const db = await getPglite();
  return db.transaction(async (tx) => {
    const client: DbClient = {
      async query<R extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
        const res = await tx.query<R>(text, params);
        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          command: '',
          oid: 0,
          fields: [],
        };
      },
    };
    return fn(client);
  });
}

export async function checkDbHealth(): Promise<boolean> {
  try {
    await query('SELECT 1 AS ok');
    return true;
  } catch {
    return false;
  }
}

export async function closeDb(): Promise<void> {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (pgliteInstance) {
    await pgliteInstance.close();
    pgliteInstance = null;
  }
}

export function resetPgliteForTests(instance: PGlite | null): void {
  pgliteInstance = instance;
}
