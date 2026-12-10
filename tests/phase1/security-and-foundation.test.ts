import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';
import {
  createDatabaseContext,
  runPhase1Migrations,
  type DatabaseContext,
} from '../../server/db/client.ts';
import { ForbiddenError, ValidationError } from '../../server/lib/errors.ts';
import { createLogger, redactSensitiveData } from '../../server/lib/logger.ts';
import { LocalMemoryJobQueueStub } from '../../server/providers/queue.ts';
import {
  buildTenantObjectKey,
  LocalStorageProvider,
} from '../../server/providers/storage.ts';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const DOC_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('Phase 1 Storage, Queue, Logger & Express Shell', () => {
  let tmpDir: string;
  let db: DatabaseContext;
  let storage: LocalStorageProvider;
  let queue: LocalMemoryJobQueueStub;

  beforeAll(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'edip-p1-'));
    db = await createDatabaseContext();
    await runPhase1Migrations(db);
    storage = new LocalStorageProvider(tmpDir);
    queue = new LocalMemoryJobQueueStub();
  });

  afterAll(async () => {
    await db.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('stores and retrieves tenant artifacts while blocking path traversal and cross-tenant keys', async () => {
    const key = buildTenantObjectKey(TENANT_A, DOC_1, 'invoice.pdf');
    const content = Buffer.from('%PDF-1.7 sample');
    const stored = await storage.putObject({
      tenantId: TENANT_A,
      objectKey: key,
      body: content,
      contentType: 'application/pdf',
    });

    expect(stored.byteSize).toBe(content.byteLength);
    const loaded = await storage.getObject({ tenantId: TENANT_A, objectKey: key });
    expect(loaded.equals(content)).toBe(true);

    await expect(
      storage.getObject({ tenantId: TENANT_B, objectKey: key }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await expect(
      storage.getObject({
        tenantId: TENANT_A,
        objectKey: `tenants/${TENANT_A}/../../etc/passwd`,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    expect(() => buildTenantObjectKey('not-a-uuid', DOC_1, 'a.pdf')).toThrow(ValidationError);
  });

  it('redacts sensitive secrets and PII fields from structured logs', () => {
    const lines: string[] = [];
    const logger = createLogger({ level: 'info', sink: (line) => lines.push(line) });

    logger.info('Auth attempt', {
      authorization: 'Bearer super-secret-jwt',
      api_key: 'edip_live_123456',
      nested: { iban: 'DE89370400440532013000', password: 'hunter2', safeField: 'ok' },
    });

    const parsed = JSON.parse(lines[0]);
    expect(parsed.authorization).toBe('[REDACTED]');
    expect(parsed.api_key).toBe('[REDACTED]');
    expect(parsed.nested.iban).toBe('[REDACTED]');
    expect(parsed.nested.password).toBe('[REDACTED]');
    expect(parsed.nested.safeField).toBe('ok');

    const tokenRedacted = redactSensitiveData({ raw: 'AIzaSyDummyKey123456789012345' }) as {
      raw: string;
    };
    expect(tokenRedacted.raw).toBe('[REDACTED_API_KEY]');
  });

  it('enforces queue idempotency and tenant scoping on job lookup', async () => {
    const job1 = await queue.enqueue({
      tenantId: TENANT_A,
      documentId: DOC_1,
      idempotencyKey: 'upload-batch-001',
      stage: 'REGISTERED',
    });
    const job2 = await queue.enqueue({
      tenantId: TENANT_A,
      documentId: DOC_1,
      idempotencyKey: 'upload-batch-001',
      stage: 'REGISTERED',
    });

    expect(job2.jobId).toBe(job1.jobId);
    expect(await queue.getJob(TENANT_A, job1.jobId)).not.toBeNull();
    expect(await queue.getJob(TENANT_B, job1.jobId)).toBeNull();
  });

  it('serves /api/v1/health, /api/v1/workspaces, security headers, and 404 envelope', async () => {
    const logger = createLogger({ sink: () => {} });
    const app = createApp({ db, storage, queue, logger });

    const healthRes = await request(app).get('/api/v1/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers['x-content-type-options']).toBe('nosniff');
    expect(healthRes.headers['referrer-policy']).toBe('no-referrer');
    expect(healthRes.body.status).toBe('healthy');
    expect(healthRes.body.database.connected).toBe(true);
    expect(healthRes.body.database.rlsSupported).toBe(true);
    expect(healthRes.body.database.migrationApplied).toBe(true);

    const wsRes = await request(app).get('/api/v1/workspaces');
    expect(wsRes.status).toBe(200);
    expect(wsRes.body.totalWorkspaces).toBe(17);

    const missingRes = await request(app).get('/api/v1/nonexistent');
    expect(missingRes.status).toBe(404);
    expect(missingRes.body.error.code).toBe('NOT_FOUND');
    expect(typeof missingRes.body.error.requestId).toBe('string');
  });
});
