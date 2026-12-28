import { Pool, type PoolClient } from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

export type Db = NodePgDatabase<typeof schema>;

export function createPool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export function createDb(pool: Pool): Db {
  return drizzle(pool, { schema });
}

export interface DbContext {
  userId?: string | null;
  isSuperAdmin?: boolean;
  dioceseIds?: string[];
  foraneIds?: string[];
  churchIds?: string[];
  requestId?: string | null;
}

/**
 * Runs a callback inside a transaction with Postgres local RLS session variables set.
 * Using SET LOCAL ensures variables never leak across pooled connections.
 */
export async function withDbContext<T>(
  pool: Pool,
  ctx: DbContext,
  fn: (client: PoolClient, db: Db) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.user_id', $1, true)`, [ctx.userId ?? '']);
    await client.query(`SELECT set_config('app.is_super_admin', $1, true)`, [
      ctx.isSuperAdmin ? 'true' : 'false',
    ]);
    await client.query(`SELECT set_config('app.diocese_ids', $1, true)`, [
      (ctx.dioceseIds ?? []).join(','),
    ]);
    await client.query(`SELECT set_config('app.forane_ids', $1, true)`, [
      (ctx.foraneIds ?? []).join(','),
    ]);
    await client.query(`SELECT set_config('app.church_ids', $1, true)`, [
      (ctx.churchIds ?? []).join(','),
    ]);
    await client.query(`SELECT set_config('app.request_id', $1, true)`, [ctx.requestId ?? '']);

    const db = drizzle(client, { schema });
    const result = await fn(client, db);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
