import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabaseContext,
  runPhase1Migrations,
  type DatabaseContext,
} from '../../server/db/client.ts';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

describe('PostgreSQL FORCE ROW LEVEL SECURITY Isolation (Phase 1)', () => {
  let ctx: DatabaseContext;

  beforeAll(async () => {
    ctx = await createDatabaseContext();
    await runPhase1Migrations(ctx);

    await ctx.queryRaw(
      `INSERT INTO organizations (id, name, slug) VALUES ($1, 'Acme Finance', 'acme-fin'), ($2, 'Beta Logistics', 'beta-log')`,
      [TENANT_A, TENANT_B],
    );

    await ctx.queryRaw(
      `INSERT INTO documents (tenant_id, original_filename, mime_type, byte_size, sha256_hash, storage_key)
       VALUES
         ($1, 'acme-inv-001.pdf', 'application/pdf', 1200, 'hash_a1', 'tenants/${TENANT_A}/documents/d1/orig.pdf'),
         ($2, 'beta-inv-009.pdf', 'application/pdf', 2400, 'hash_b1', 'tenants/${TENANT_B}/documents/d2/orig.pdf')`,
      [TENANT_A, TENANT_B],
    );
  });

  afterAll(async () => {
    await ctx.close();
  });

  it('enforces FORCE ROW LEVEL SECURITY on all tenant-scoped tables', async () => {
    const rows = await ctx.queryRaw<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT relname, relrowsecurity, relforcerowsecurity
       FROM pg_class
       WHERE relname IN ('memberships', 'document_types', 'extraction_schemas', 'documents', 'processing_jobs', 'audit_logs')
       ORDER BY relname`,
    );

    expect(rows).toHaveLength(6);
    for (const row of rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
  });

  it('isolates reads to the active tenant under non-superuser edip_app role', async () => {
    const tenantADocs = await ctx.withTenantContext(TENANT_A, async (txQuery) => {
      return txQuery<{ original_filename: string; tenant_id: string }>(
        'SELECT original_filename, tenant_id FROM documents',
      );
    });

    expect(tenantADocs).toHaveLength(1);
    expect(tenantADocs[0].original_filename).toBe('acme-inv-001.pdf');
    expect(tenantADocs[0].tenant_id).toBe(TENANT_A);

    const tenantBDocs = await ctx.withTenantContext(TENANT_B, async (txQuery) => {
      return txQuery<{ original_filename: string; tenant_id: string }>(
        'SELECT original_filename, tenant_id FROM documents',
      );
    });

    expect(tenantBDocs).toHaveLength(1);
    expect(tenantBDocs[0].original_filename).toBe('beta-inv-009.pdf');
    expect(tenantBDocs[0].tenant_id).toBe(TENANT_B);
  });

  it('blocks cross-tenant writes when app.current_tenant_id differs from row tenant_id', async () => {
    await expect(
      ctx.withTenantContext(TENANT_A, async (txQuery) => {
        await txQuery(
          `INSERT INTO documents (tenant_id, original_filename, mime_type, byte_size, sha256_hash, storage_key)
           VALUES ($1, 'spoofed.pdf', 'application/pdf', 100, 'hash_x', 'tenants/${TENANT_B}/documents/d9/orig.pdf')`,
          [TENANT_B],
        );
      }),
    ).rejects.toThrow();
  });

  it('returns zero rows under non-superuser edip_app role when no tenant context is set', async () => {
    await ctx.execSql('BEGIN');
    await ctx.execSql('SET LOCAL ROLE edip_app');
    const rows = await ctx.queryRaw('SELECT id FROM documents');
    await ctx.execSql('ROLLBACK');

    expect(rows).toHaveLength(0);
  });
});
