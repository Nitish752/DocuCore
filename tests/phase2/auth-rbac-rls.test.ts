import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';
import {
  createDatabaseContext,
  runAllMigrations,
  type DatabaseContext,
} from '../../server/db/client.ts';
import { createLogger } from '../../server/lib/logger.ts';
import { PgDurableJobQueue } from '../../server/providers/pg-queue.ts';
import { LocalMemoryJobQueueStub } from '../../server/providers/queue.ts';
import { LocalStorageProvider } from '../../server/providers/storage.ts';
import { buildCleanInvoicePdf } from '../helpers/pdf-fixture.ts';

describe('Phase 2: Multi-Tenant Auth, RBAC, IDOR & Full FORCE RLS Isolation', () => {
  let db: DatabaseContext;
  let storageDir: string;
  let app: ReturnType<typeof createApp>;

  let orgAToken = '';
  let orgBToken = '';
  let orgAReviewerToken = '';
  let orgAAnalystToken = '';
  let orgAViewerToken = '';
  let orgADocId = '';

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'edip-p2-'));
    db = await createDatabaseContext();
    await runAllMigrations(db);
    const storage = new LocalStorageProvider(storageDir);
    const queue = new LocalMemoryJobQueueStub();
    void PgDurableJobQueue;
    const logger = createLogger({ sink: () => {} });
    app = createApp({ db, storage, queue, logger });

    const regA = await request(app).post('/api/v1/auth/register').send({
      organizationName: 'Alpha Treasury Corp',
      fullName: 'Alice Owner',
      email: 'alice@alpha.test',
      password: 'Password123!',
    });
    expect(regA.status).toBe(201);
    orgAToken = regA.body.token;

    const regB = await request(app).post('/api/v1/auth/register').send({
      organizationName: 'Beta Freight LLC',
      fullName: 'Bob Owner',
      email: 'bob@beta.test',
      password: 'Password123!',
    });
    expect(regB.status).toBe(201);
    orgBToken = regB.body.token;

    // Add REVIEWER, ANALYST, VIEWER to Org A
    for (const member of [
      { email: 'rev@alpha.test', fullName: 'Rita Reviewer', password: 'Password123!', role: 'REVIEWER' },
      { email: 'ana@alpha.test', fullName: 'Andy Analyst', password: 'Password123!', role: 'ANALYST' },
      { email: 'view@alpha.test', fullName: 'Vicky Viewer', password: 'Password123!', role: 'VIEWER' },
    ]) {
      const mRes = await request(app)
        .post('/api/v1/organizations/members')
        .set('Authorization', `Bearer ${orgAToken}`)
        .send(member);
      expect(mRes.status).toBe(201);
    }

    const revLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'rev@alpha.test', password: 'Password123!' });
    expect(revLogin.status).toBe(200);
    orgAReviewerToken = revLogin.body.token;

    const anaLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ana@alpha.test', password: 'Password123!' });
    expect(anaLogin.status).toBe(200);
    orgAAnalystToken = anaLogin.body.token;

    const viewLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'view@alpha.test', password: 'Password123!' });
    expect(viewLogin.status).toBe(200);
    orgAViewerToken = viewLogin.body.token;

    const pdf = await buildCleanInvoicePdf();
    const uploadRes = await request(app)
      .post('/api/v1/documents')
      .set('Authorization', `Bearer ${orgAToken}`)
      .field('extractionMode', 'deterministic')
      .attach('file', pdf, { filename: 'alpha-invoice.pdf', contentType: 'application/pdf' });
    expect(uploadRes.status).toBe(201);
    orgADocId = uploadRes.body.documentId;
  });

  afterAll(async () => {
    await db.close();
    await fs.rm(storageDir, { recursive: true, force: true });
  });

  it('enforces FORCE ROW LEVEL SECURITY across all 18 tenant-scoped tables', async () => {
    const rows = await db.queryRaw<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT relname, relrowsecurity, relforcerowsecurity
       FROM pg_class
       WHERE relname IN (
         'memberships', 'document_types', 'extraction_schemas', 'documents', 'processing_jobs', 'audit_logs',
         'batches', 'document_pages', 'job_stage_runs', 'extraction_runs', 'extracted_fields',
         'validation_results', 'review_tasks', 'field_corrections', 'api_keys', 'webhook_endpoints',
         'webhook_deliveries', 'usage_ledger'
       )`,
    );
    expect(rows).toHaveLength(18);
    for (const r of rows) {
      expect(r.relrowsecurity).toBe(true);
      expect(r.relforcerowsecurity).toBe(true);
    }
  });

  it('rejects invalid credentials and supports /auth/me verification', async () => {
    const bad = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'alice@alpha.test', password: 'WrongPassword!' });
    expect(bad.status).toBe(401);

    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${orgAToken}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('alice@alpha.test');
    expect(me.body.user.role).toBe('OWNER');
  });

  it('seeds immutable 1.0.0 canonical schemas for every registered organization', async () => {
    const res = await request(app).get('/api/v1/schemas').set('Authorization', `Bearer ${orgAToken}`);
    expect(res.status).toBe(200);
    const keys = res.body.schemas.map((s: { document_type_key: string; version: string }) => `${s.document_type_key}@${s.version}`);
    expect(keys).toEqual(
      expect.arrayContaining(['invoice@1.0.0', 'receipt@1.0.0', 'purchase_order@1.0.0', 'contract@1.0.0']),
    );
  });

  it('enforces strict RBAC across VIEWER, REVIEWER, ANALYST, and OWNER roles', async () => {
    // VIEWER cannot edit fields or approve
    const viewerEdit = await request(app)
      .patch(`/api/v1/documents/${orgADocId}/fields`)
      .set('Authorization', `Bearer ${orgAViewerToken}`)
      .send({ updates: { total_amount: '999.00' } });
    expect(viewerEdit.status).toBe(403);

    const viewerApprove = await request(app)
      .post(`/api/v1/documents/${orgADocId}/review/decision`)
      .set('Authorization', `Bearer ${orgAViewerToken}`)
      .send({ decision: 'APPROVED' });
    expect(viewerApprove.status).toBe(403);

    const viewerAudit = await request(app)
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${orgAViewerToken}`);
    expect(viewerAudit.status).toBe(403);

    // REVIEWER cannot manage members, schemas, keys, or webhooks
    const revMember = await request(app)
      .post('/api/v1/organizations/members')
      .set('Authorization', `Bearer ${orgAReviewerToken}`)
      .send({ email: 'new@alpha.test', fullName: 'New User', password: 'Password123!', role: 'VIEWER' });
    expect(revMember.status).toBe(403);

    const revKeys = await request(app)
      .post('/api/v1/api-keys')
      .set('Authorization', `Bearer ${orgAReviewerToken}`)
      .send({ name: 'rogue', scopes: ['documents:read'] });
    expect(revKeys.status).toBe(403);

    // ANALYST can view audit logs and sees PII masking enabled
    const anaAudit = await request(app)
      .get('/api/v1/audit-logs')
      .set('Authorization', `Bearer ${orgAAnalystToken}`);
    expect(anaAudit.status).toBe(200);
    expect(anaAudit.body.logs.length).toBeGreaterThan(0);

    const anaExtraction = await request(app)
      .get(`/api/v1/documents/${orgADocId}/extraction`)
      .set('Authorization', `Bearer ${orgAAnalystToken}`);
    expect(anaExtraction.status).toBe(200);
    expect(anaExtraction.body.maskPii).toBe(true);
    expect(anaExtraction.body.run.structured_payload.vendor.tax_id).toBe('****9104');

    const ownerExtraction = await request(app)
      .get(`/api/v1/documents/${orgADocId}/extraction`)
      .set('Authorization', `Bearer ${orgAToken}`);
    expect(ownerExtraction.body.maskPii).toBe(false);
    expect(ownerExtraction.body.run.structured_payload.vendor.tax_id).toBe('US-94-3829104');
  });

  it('blocks all cross-tenant IDOR reads, writes, downloads, and deletes between Org A and Org B', async () => {
    expect((await request(app).get(`/api/v1/documents/${orgADocId}`).set('Authorization', `Bearer ${orgBToken}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/documents/${orgADocId}/file`).set('Authorization', `Bearer ${orgBToken}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/documents/${orgADocId}/extraction`).set('Authorization', `Bearer ${orgBToken}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/documents/${orgADocId}/export`).set('Authorization', `Bearer ${orgBToken}`)).status).toBe(404);
    expect(
      (
        await request(app)
          .patch(`/api/v1/documents/${orgADocId}/fields`)
          .set('Authorization', `Bearer ${orgBToken}`)
          .send({ updates: { total_amount: '1.00' } })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .post(`/api/v1/documents/${orgADocId}/review/decision`)
          .set('Authorization', `Bearer ${orgBToken}`)
          .send({ decision: 'APPROVED' })
      ).status,
    ).toBe(404);
    expect((await request(app).delete(`/api/v1/documents/${orgADocId}`).set('Authorization', `Bearer ${orgBToken}`)).status).toBe(404);

    const orgBList = await request(app).get('/api/v1/documents').set('Authorization', `Bearer ${orgBToken}`);
    expect(orgBList.status).toBe(200);
    expect(orgBList.body.documents).toHaveLength(0);
  });
});
