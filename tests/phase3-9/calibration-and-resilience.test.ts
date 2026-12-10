import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  computeCalibratedConfidence,
  computeExpectedCalibrationError,
} from '../../server/calibration/calibrator.ts';
import {
  createDatabaseContext,
  runAllMigrations,
  type DatabaseContext,
} from '../../server/db/client.ts';
import { seedDefaultTenantSchemas } from '../../server/db/seed-tenant.ts';
import type { ExtractionProvider } from '../../server/extraction/types.ts';
import { createLogger } from '../../server/lib/logger.ts';
import { HybridOcrService } from '../../server/ocr/sidecar-adapter.ts';
import { DocumentPipelineOrchestrator } from '../../server/pipeline/orchestrator.ts';
import { PgDurableJobQueue } from '../../server/providers/pg-queue.ts';
import { buildTenantObjectKey, LocalStorageProvider } from '../../server/providers/storage.ts';
import {
  normalizeCurrencyCode,
  normalizeDecimalString,
  normalizeIsoDate,
} from '../../server/validation/normalizer.ts';
import { buildCleanInvoicePdf } from '../helpers/pdf-fixture.ts';

describe('Calibration, Normalizers, Job Queue Bounded Retries & Pipeline Resilience', () => {
  let db: DatabaseContext;
  let storageDir: string;
  let storage: LocalStorageProvider;
  let tenantId = '33333333-3333-4333-8333-333333333333';

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'edip-cal-'));
    db = await createDatabaseContext();
    await runAllMigrations(db);
    storage = new LocalStorageProvider(storageDir);
    await db.queryRaw(
      `INSERT INTO organizations (id, name, slug) VALUES ($1, 'Cal Test Org', 'cal-test-org')`,
      [tenantId],
    );
    await db.withTenantContext(tenantId, async (txQuery) => {
      await seedDefaultTenantSchemas(txQuery, tenantId);
    });
  });

  afterAll(async () => {
    await db.close();
    await fs.rm(storageDir, { recursive: true, force: true });
  });

  it('normalizes European/US decimals, calendar dates, and currency symbols deterministically', () => {
    expect(normalizeDecimalString('€ 1.250,50')).toBe('1250.50');
    expect(normalizeDecimalString('$1,250.50')).toBe('1250.50');
    expect(normalizeDecimalString('(120.50)')).toBe('-120.50');
    expect(normalizeDecimalString('not-a-number')).toBeNull();

    expect(normalizeIsoDate('15.03.2026')).toBe('2026-03-15');
    expect(normalizeIsoDate('March 15, 2026')).toBe('2026-03-15');
    expect(normalizeIsoDate('2026-02-30')).toBeNull();

    expect(normalizeCurrencyCode('€1.250,50', '')).toBe('EUR');
    expect(normalizeCurrencyCode('', 'Total due in GBP 450.00')).toBe('GBP');
  });

  it('calibrates confidence conservatively across origins and computes ECE accurately', () => {
    const missing = computeCalibratedConfidence({
      ocrConfidence: 1,
      groundingScore: 1,
      normalizationClean: false,
      deterministicSupport: 1,
      valueOrigin: 'MISSING',
    });
    expect(missing.calibratedConfidence).toBe(0);

    const illegible = computeCalibratedConfidence({
      ocrConfidence: 0.2,
      groundingScore: 0.2,
      normalizationClean: false,
      deterministicSupport: 0.5,
      valueOrigin: 'ILLEGIBLE',
    });
    expect(illegible.calibratedConfidence).toBeLessThanOrEqual(0.2);

    const ruleFailed = computeCalibratedConfidence({
      ocrConfidence: 1,
      groundingScore: 1,
      normalizationClean: true,
      deterministicSupport: 0.0,
      valueOrigin: 'EXTRACTED',
    });
    expect(ruleFailed.calibratedConfidence).toBeLessThanOrEqual(0.45);

    const perfectCal = computeExpectedCalibrationError([
      { confidence: 0.95, correct: true },
      { confidence: 0.95, correct: true },
      { confidence: 0.15, correct: false },
    ]);
    expect(perfectCal).toBeGreaterThanOrEqual(0);
    expect(perfectCal).toBeLessThan(0.15);
  });

  it('enforces bounded retries (max 5) and cancellation in PgDurableJobQueue', async () => {
    const queue = new PgDurableJobQueue(db);
    const docId = '44444444-4444-4444-8444-444444444444';

    const job = await db.withTenantContext(tenantId, async (txQuery) => {
      await txQuery(
        `INSERT INTO documents (id, tenant_id, original_filename, mime_type, byte_size, sha256_hash, storage_key)
         VALUES ($1, $2, 'qtest.pdf', 'application/pdf', 100, 'qhash', 'tenants/${tenantId}/documents/${docId}/q.pdf')`,
        [docId, tenantId],
      );
      const enq = await queue.enqueueIdempotent(txQuery, {
        tenantId,
        documentId: docId,
        idempotencyKey: 'queue-retry-test-1',
      });
      await txQuery('UPDATE processing_jobs SET attempt_count = 5 WHERE id = $1', [enq.job.id]);
      return enq.job;
    });

    await expect(queue.prepareRetry(tenantId, job.id)).rejects.toThrow(/Maximum bounded retry/);

    const cancelled = await queue.cancelJob(tenantId, job.id);
    expect(cancelled.status).toBe('CANCELLED');
  });

  it('throws clean 503 AppError when an injected extraction provider fails explicitly', async () => {
    const failingProvider: ExtractionProvider = {
      providerName: 'mock-failing-ai',
      extractDocument: async () => {
        throw new Error('503 UNAVAILABLE');
      },
    };
    const orchestrator = new DocumentPipelineOrchestrator({
      db,
      storage,
      ocr: new HybridOcrService(),
      logger: createLogger({ sink: () => {} }),
      extractionProvider: failingProvider,
    });

    const pdf = await buildCleanInvoicePdf({ invoiceNumber: 'INV-FAIL-1' });
    const docId = '55555555-5555-4555-8555-555555555555';
    const key = buildTenantObjectKey(tenantId, docId, 'inv.pdf');
    await storage.putObject({ tenantId, objectKey: key, body: pdf, contentType: 'application/pdf' });

    const queue = new PgDurableJobQueue(db);
    const jobId = await db.withTenantContext(tenantId, async (txQuery) => {
      await txQuery(
        `INSERT INTO documents (id, tenant_id, original_filename, mime_type, byte_size, sha256_hash, storage_key)
         VALUES ($1, $2, 'inv.pdf', 'application/pdf', $3, 'fhash', $4)`,
        [docId, tenantId, pdf.byteLength, key],
      );
      const enq = await queue.enqueueIdempotent(txQuery, {
        tenantId,
        documentId: docId,
        idempotencyKey: 'fail-provider-1',
      });
      return enq.job.id;
    });

    await expect(
      orchestrator.processDocument({
        tenantId,
        documentId: docId,
        jobId,
        actorId: 'system',
        extractionMode: 'gemini',
      }),
    ).rejects.toThrow(/503 UNAVAILABLE/);

    const jobs = await db.withTenantContext(tenantId, async (txQuery) => {
      return txQuery<{ status: string }>('SELECT status FROM processing_jobs WHERE id = $1', [jobId]);
    });
    expect(jobs[0].status).toBe('FAILED');
  });
});
