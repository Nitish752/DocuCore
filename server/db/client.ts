import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { Pool } from 'pg';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import * as schema from './schema.ts';

export type DbEngine = 'postgres' | 'pglite';

export type TenantQueryFn = <R = Record<string, unknown>>(
  sql: string,
  params?: unknown[],
) => Promise<R[]>;

export interface DatabaseContext {
  engine: DbEngine;
  db: ReturnType<typeof drizzlePg<typeof schema>> | ReturnType<typeof drizzlePglite<typeof schema>>;
  execSql: (sql: string) => Promise<void>;
  queryRaw: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;
  withTenantContext: <T>(tenantId: string, fn: (txQuery: TenantQueryFn) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createDatabaseContext(options?: {
  databaseUrl?: string;
  pgliteDataDir?: string;
}): Promise<DatabaseContext> {
  const databaseUrl = options?.databaseUrl ?? process.env.DATABASE_URL?.trim();

  if (databaseUrl) {
    const pool = new Pool({ connectionString: databaseUrl });
    const db = drizzlePg(pool, { schema });

    return {
      engine: 'postgres',
      db,
      execSql: async (sql: string) => {
        await pool.query(sql);
      },
      queryRaw: async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
        const result = await pool.query(sql, params);
        return result.rows as T[];
      },
      withTenantContext: async <T>(tenantId: string, fn: (txQuery: TenantQueryFn) => Promise<T>) => {
        if (!UUID_REGEX.test(tenantId)) {
          throw new Error('Invalid tenant UUID format for RLS context');
        }
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query('SET LOCAL ROLE edip_app');
          await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
          const result = await fn(async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
            const res = await client.query(sql, params);
            return res.rows as R[];
          });
          await client.query('COMMIT');
          return result;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
      close: async () => {
        await pool.end();
      },
    };
  }

  const pglite = new PGlite(options?.pgliteDataDir);
  const db = drizzlePglite(pglite, { schema });

  return {
    engine: 'pglite',
    db,
    execSql: async (sql: string) => {
      await pglite.exec(sql);
    },
    queryRaw: async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
      const result = await pglite.query<T>(sql, params);
      return result.rows;
    },
    withTenantContext: async <T>(tenantId: string, fn: (txQuery: TenantQueryFn) => Promise<T>) => {
      if (!UUID_REGEX.test(tenantId)) {
        throw new Error('Invalid tenant UUID format for RLS context');
      }
      return pglite.transaction(async (tx) => {
        await tx.exec('SET LOCAL ROLE edip_app');
        await tx.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
        return fn(async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          const res = await tx.query<R>(sql, params);
          return res.rows;
        });
      });
    },
    close: async () => {
      await pglite.close();
    },
  };
}

export async function runAllMigrations(ctx: DatabaseContext): Promise<void> {
  const migrationsDir = path.resolve(process.cwd(), 'server/db/migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await ctx.execSql(sql);
  }
}

export async function runPhase1Migrations(ctx: DatabaseContext): Promise<void> {
  await runAllMigrations(ctx);
}
