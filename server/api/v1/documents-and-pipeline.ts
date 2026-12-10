import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { createAuthMiddleware, recordAuditLog, requireScope } from '../../auth/middleware.ts';
import type { DatabaseContext } from '../../db/client.ts';
import { MAX_FILE_BYTES, validateUploadedFile } from '../../ingestion/validator.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/errors.ts';
import type { Logger } from '../../lib/logger.ts';
import type { OcrProvider } from '../../ocr/types.ts';
import { DocumentPipelineOrchestrator } from '../../pipeline/orchestrator.ts';
import { PgDurableJobQueue } from '../../providers/pg-queue.ts';
import { buildTenantObjectKey, type StorageProvider } from '../../providers/storage.ts';
import type { WebhookDispatcher } from '../../webhooks/dispatcher.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_BYTES + 1024, files: 100 },
});

function toCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function createDocumentsAndPipelineRouter(deps: {
  db: DatabaseContext;
  storage: StorageProvider;
  ocr: OcrProvider;
  logger: Logger;
  webhooks: WebhookDispatcher;
}): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(deps.db);
  const queue = new PgDurableJobQueue(deps.db);
  const orchestrator = new DocumentPipelineOrchestrator({
    db: deps.db,
    storage: deps.storage,
    ocr: deps.ocr,
    logger: deps.logger,
    webhooks: deps.webhooks,
  });

  async function ingestSingleFile(params: {
    tenantId: string;
    actorId: string;
    actorType: 'USER' | 'API_KEY';
    file: Express.Multer.File;
    idempotencyKey: string;
    batchId?: string | null;
    docTypeHint?: string;
    extractionMode?: 'auto' | 'deterministic' | 'gemini';
  }) {
    const validated = await validateUploadedFile({
      buffer: params.file.buffer,
      originalFilename: params.file.originalname,
      declaredMimeType: params.file.mimetype,
    });

    const docId = crypto.randomUUID();
    const objectKey = buildTenantObjectKey(params.tenantId, docId, `original_${validated.sanitizedFilename}`);

    const registration = await deps.db.withTenantContext(params.tenantId, async (txQuery) => {
      const existingJobs = await txQuery<{ id: string; document_id: string; status: string }>(
        'SELECT id, document_id, status FROM processing_jobs WHERE idempotency_key = $1 LIMIT 1',
        [params.idempotencyKey],
      );
      if (existingJobs.length > 0) {
        return {
          deduplicated: true,
          documentId: existingJobs[0].document_id,
          jobId: existingJobs[0].id,
          isDuplicateFile: false,
        };
      }

      const sameHash = await txQuery<{ id: string }>(
        `SELECT id FROM documents WHERE sha256_hash = $1 AND deleted_at IS NULL LIMIT 1`,
        [validated.sha256],
      );
      const duplicateOfDocId = sameHash.length > 0 ? sameHash[0].id : null;

      await deps.storage.putObject({
        tenantId: params.tenantId,
        objectKey,
        body: params.file.buffer,
        contentType: validated.mimeType,
      });

      const orgRow = await txQuery<{ retention_days_default: number }>(
        'SELECT retention_days_default FROM organizations WHERE id = $1 LIMIT 1',
        [params.tenantId],
      );
      const retentionDays = orgRow[0]?.retention_days_default ?? 365;

      await txQuery(
        `INSERT INTO documents (
           id, tenant_id, batch_id, original_filename, mime_type, byte_size,
           sha256_hash, storage_key, is_duplicate, duplicate_of_doc_id,
           retention_expires_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
           NOW() + ($11::text || ' days')::interval
         )`,
        [
          docId,
          params.tenantId,
          params.batchId ?? null,
          validated.sanitizedFilename,
          validated.mimeType,
          validated.byteSize,
          validated.sha256,
          objectKey,
          Boolean(duplicateOfDocId),
          duplicateOfDocId,
          String(retentionDays),
        ],
      );

      const enqueued = await queue.enqueueIdempotent(txQuery, {
        tenantId: params.tenantId,
        documentId: docId,
        idempotencyKey: params.idempotencyKey,
      });

      await recordAuditLog(txQuery, {
        tenantId: params.tenantId,
        actorType: params.actorType,
        actorId: params.actorId,
        action: 'DOCUMENT_INGESTED',
        resourceType: 'document',
        resourceId: docId,
        diff: {
          filename: validated.sanitizedFilename,
          mimeType: validated.mimeType,
          byteSize: validated.byteSize,
          isDuplicateFile: Boolean(duplicateOfDocId),
        },
      });

      return {
        deduplicated: false,
        documentId: docId,
        jobId: enqueued.job.id,
        isDuplicateFile: Boolean(duplicateOfDocId),
      };
    });

    if (registration.deduplicated) {
      return { ...registration, processed: null };
    }

    const processed = await orchestrator.processDocument({
      tenantId: params.tenantId,
      documentId: registration.documentId,
      jobId: registration.jobId,
      actorId: params.actorId,
      docTypeHint: params.docTypeHint,
      extractionMode: params.extractionMode,
    });

    return { ...registration, processed };
  }

  router.post(
    '/documents',
    requireAuth,
    requireScope('documents:write'),
    upload.single('file'),
    async (req, res, next) => {
      try {
        if (!req.file) {
          throw new ValidationError('Missing multipart file field "file"');
        }
        const tenantId = req.auth!.tenantId;
        const actorId = req.auth!.userId ?? req.auth!.apiKeyId ?? 'system';
        const idempotencyKey =
          (req.headers['idempotency-key'] as string | undefined)?.trim() || crypto.randomUUID();
        const docTypeHint = typeof req.body?.docTypeHint === 'string' ? req.body.docTypeHint : undefined;
        const mode =
          req.body?.extractionMode === 'gemini' || req.body?.extractionMode === 'deterministic'
            ? req.body.extractionMode
            : 'auto';

        const result = await ingestSingleFile({
          tenantId,
          actorId,
          actorType: req.auth!.actorType,
          file: req.file,
          idempotencyKey,
          docTypeHint,
          extractionMode: mode,
        });

        res.status(result.deduplicated ? 200 : 201).json({
          documentId: result.documentId,
          jobId: result.jobId,
          deduplicated: result.deduplicated,
          isDuplicateFile: result.isDuplicateFile,
          processing: result.processed,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/batches',
    requireAuth,
    requireScope('documents:write'),
    upload.array('files', 100),
    async (req, res, next) => {
      try {
        const files = (req.files as Express.Multer.File[] | undefined) ?? [];
        if (files.length === 0) {
          throw new ValidationError('Provide at least one file under "files"');
        }
        const tenantId = req.auth!.tenantId;
        const actorId = req.auth!.userId ?? req.auth!.apiKeyId ?? 'system';
        const batchName =
          typeof req.body?.name === 'string' && req.body.name.trim()
            ? req.body.name.trim()
            : `Batch ${new Date().toISOString().slice(0, 16)}`;
        const mode =
          req.body?.extractionMode === 'gemini' || req.body?.extractionMode === 'deterministic'
            ? req.body.extractionMode
            : 'auto';

        const batchId = await deps.db.withTenantContext(tenantId, async (txQuery) => {
          const rows = await txQuery<{ id: string }>(
            `INSERT INTO batches (tenant_id, name, source, status, total_count, created_by)
             VALUES ($1, $2, $3, 'PROCESSING', $4, $5)
             RETURNING id`,
            [tenantId, batchName, req.auth!.actorType === 'API_KEY' ? 'API' : 'WEB', files.length, req.auth!.userId ?? null],
          );
          return rows[0].id;
        });

        let completedCount = 0;
        let failedCount = 0;
        const items: Array<Record<string, unknown>> = [];

        for (let idx = 0; idx < files.length; idx++) {
          const file = files[idx];
          try {
            const resItem = await ingestSingleFile({
              tenantId,
              actorId,
              actorType: req.auth!.actorType,
              file,
              idempotencyKey: `batch:${batchId}:${idx}:${crypto.randomUUID()}`,
              batchId,
              extractionMode: mode,
            });
            completedCount++;
            items.push({
              filename: file.originalname,
              status: 'COMPLETED',
              documentId: resItem.documentId,
              reviewStatus: resItem.processed?.reviewStatus,
            });
          } catch (itemErr) {
            failedCount++;
            items.push({
              filename: file.originalname,
              status: 'FAILED',
              error: itemErr instanceof Error ? itemErr.message : 'Ingestion failed',
            });
          }
        }

        const finalStatus =
          failedCount === 0 ? 'COMPLETED' : completedCount === 0 ? 'FAILED' : 'PARTIAL';

        await deps.db.withTenantContext(tenantId, async (txQuery) => {
          await txQuery(
            `UPDATE batches SET status = $1, completed_count = $2, failed_count = $3 WHERE id = $4`,
            [finalStatus, completedCount, failedCount, batchId],
          );
        });

        await deps.webhooks.emitEvent({
          tenantId,
          eventType: 'batch.completed',
          payload: { batchId, status: finalStatus, totalCount: files.length, completedCount, failedCount },
        });

        res.status(201).json({
          batchId,
          status: finalStatus,
          totalCount: files.length,
          completedCount,
          failedCount,
          items,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/batches', requireAuth, requireScope('documents:read'), async (req, res, next) => {
    try {
      const batches = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        return txQuery('SELECT * FROM batches ORDER BY created_at DESC LIMIT 50');
      });
      res.json({ batches });
    } catch (err) {
      next(err);
    }
  });

  router.get('/batches/:batchId/export', requireAuth, requireScope('exports:read'), async (req, res, next) => {
    try {
      const format = req.query.format === 'csv' ? 'csv' : 'json';
      const rows = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        return txQuery<{
          id: string;
          original_filename: string;
          classification_type: string;
          review_status: string;
          structured_payload: Record<string, unknown> | null;
        }>(
          `SELECT d.id, d.original_filename, d.classification_type, d.review_status, er.structured_payload
           FROM documents d
           LEFT JOIN extraction_runs er ON er.document_id = d.id AND er.is_current = TRUE
           WHERE d.batch_id = $1 AND d.deleted_at IS NULL
           ORDER BY d.created_at ASC`,
          [req.params.batchId],
        );
      });

      if (format === 'csv') {
        const header = ['document_id', 'filename', 'doc_type', 'review_status', 'invoice_number', 'vendor', 'currency', 'total_amount'];
        const lines = [header.join(',')];
        for (const r of rows) {
          const p = r.structured_payload ?? {};
          const vendor = (p.vendor as Record<string, unknown> | undefined)?.name ?? p.merchant_name ?? '';
          lines.push(
            [
              r.id,
              r.original_filename,
              r.classification_type,
              r.review_status,
              p.invoice_number ?? p.po_number ?? '',
              vendor,
              p.currency ?? '',
              p.total_amount ?? '',
            ]
              .map(toCsvCell)
              .join(','),
          );
        }
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="batch-${req.params.batchId}.csv"`);
        res.send(lines.join('\n'));
        return;
      }

      res.json({ batchId: req.params.batchId, count: rows.length, documents: rows });
    } catch (err) {
      next(err);
    }
  });

  router.get('/documents', requireAuth, requireScope('documents:read'), async (req, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const docType = typeof req.query.docType === 'string' ? req.query.docType.trim() : '';
      const reviewStatus = typeof req.query.reviewStatus === 'string' ? req.query.reviewStatus.trim() : '';
      const limit = Math.min(Math.max(Number(req.query.limit ?? 50), 1), 100);

      const docs = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        const conditions: string[] = ['d.deleted_at IS NULL'];
        const params: unknown[] = [];

        if (docType) {
          params.push(docType);
          conditions.push(`d.classification_type = $${params.length}`);
        }
        if (reviewStatus) {
          params.push(reviewStatus);
          conditions.push(`d.review_status = $${params.length}`);
        }
        if (q) {
          params.push(q);
          const idx = params.length;
          conditions.push(`(
            d.original_filename ILIKE '%' || $${idx} || '%'
            OR EXISTS (
              SELECT 1 FROM document_pages dp
              WHERE dp.document_id = d.id AND dp.ocr_text ILIKE '%' || $${idx} || '%'
            )
            OR EXISTS (
              SELECT 1 FROM extraction_runs er
              WHERE er.document_id = d.id AND er.is_current = TRUE
                AND er.structured_payload::text ILIKE '%' || $${idx} || '%'
            )
          )`);
        }

        params.push(limit);
        const sql = `
          SELECT d.id, d.batch_id, d.original_filename, d.mime_type, d.byte_size, d.page_count,
                 d.detected_language, d.classification_type, d.classification_confidence,
                 d.ingestion_status, d.review_status, d.is_duplicate, d.created_at,
                 er.overall_confidence, er.validation_summary_status, er.structured_payload
          FROM documents d
          LEFT JOIN extraction_runs er ON er.document_id = d.id AND er.is_current = TRUE
          WHERE ${conditions.join(' AND ')}
          ORDER BY d.created_at DESC
          LIMIT $${params.length}
        `;
        return txQuery(sql, params);
      });

      res.json({ documents: docs });
    } catch (err) {
      next(err);
    }
  });

  router.get('/documents/:id', requireAuth, requireScope('documents:read'), async (req, res, next) => {
    try {
      const detail = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        const docs = await txQuery('SELECT * FROM documents WHERE id = $1 AND deleted_at IS NULL LIMIT 1', [
          req.params.id,
        ]);
        if (docs.length === 0) throw new NotFoundError('Document not found');

        const pages = await txQuery(
          `SELECT id, page_number, is_digital_text, rotation_applied_deg, width_px, height_px, ocr_text, ocr_mean_confidence, layout_ir_jsonb
           FROM document_pages WHERE document_id = $1 ORDER BY page_number ASC`,
          [req.params.id],
        );
        const jobs = await txQuery(
          'SELECT * FROM processing_jobs WHERE document_id = $1 ORDER BY created_at DESC',
          [req.params.id],
        );
        const stages =
          jobs.length > 0
            ? await txQuery(
                'SELECT * FROM job_stage_runs WHERE job_id = $1 ORDER BY created_at ASC',
                [(jobs[0] as { id: string }).id],
              )
            : [];

        return { document: docs[0], pages, jobs, stages };
      });

      res.json(detail);
    } catch (err) {
      next(err);
    }
  });

  router.get('/documents/:id/file', requireAuth, requireScope('documents:read'), async (req, res, next) => {
    try {
      const doc = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        const rows = await txQuery<{ storage_key: string; mime_type: string; original_filename: string }>(
          'SELECT storage_key, mime_type, original_filename FROM documents WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
          [req.params.id],
        );
        if (rows.length === 0) throw new NotFoundError('Document not found');
        return rows[0];
      });

      const buffer = await deps.storage.getObject({
        tenantId: req.auth!.tenantId,
        objectKey: doc.storage_key,
      });

      const safeHeaderName = doc.original_filename.replace(/["\r\n]/g, '_');
      res.setHeader('Content-Type', doc.mime_type);
      res.setHeader('Content-Disposition', `inline; filename="${safeHeaderName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  });

  router.get('/documents/:id/extraction', requireAuth, requireScope('documents:read'), async (req, res, next) => {
    try {
      const data = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        const runs = await txQuery<{
          id: string;
          schema_version: string;
          structured_payload: Record<string, unknown>;
          overall_confidence: string;
          validation_summary_status: string;
          created_at: string;
        }>(
          `SELECT id, schema_version, structured_payload, overall_confidence, validation_summary_status, created_at
           FROM extraction_runs WHERE document_id = $1 AND is_current = TRUE LIMIT 1`,
          [req.params.id],
        );
        if (runs.length === 0) throw new NotFoundError('Extraction run not found for document');
        const run = runs[0];

        const fields = await txQuery(
          'SELECT * FROM extracted_fields WHERE extraction_run_id = $1 ORDER BY field_path ASC',
          [run.id],
        );
        const validations = await txQuery(
          'SELECT * FROM validation_results WHERE extraction_run_id = $1',
          [run.id],
        );
        const corrections = await txQuery(
          'SELECT * FROM field_corrections WHERE document_id = $1 ORDER BY corrected_at DESC',
          [req.params.id],
        );

        const orgSettings = await txQuery<{ settings_jsonb: Record<string, unknown> }>(
          'SELECT settings_jsonb FROM organizations WHERE id = $1 LIMIT 1',
          [req.auth!.tenantId],
        );
        const maskPii =
          orgSettings[0]?.settings_jsonb?.maskSensitivePaymentFields === true &&
          (req.auth!.role === 'VIEWER' || req.auth!.role === 'ANALYST');

        const isSensitiveKey = (key: string) => /(tax_id|iban|routing|account_number|bank_account|card_)/i.test(key);
        const maskString = (raw: string | null) => {
          if (!raw) return raw;
          if (raw.length <= 4) return '****';
          return `****${raw.slice(-4)}`;
        };

        const maskedFields = maskPii
          ? fields.map((f) => {
              const row = f as {
                field_path: string;
                raw_value: string | null;
                normalized_value: unknown;
                supporting_text: string | null;
              };
              if (!isSensitiveKey(row.field_path)) return f;
              return {
                ...f,
                raw_value: maskString(row.raw_value),
                normalized_value: typeof row.normalized_value === 'string' ? maskString(row.normalized_value) : '****',
                supporting_text: row.supporting_text ? '[MASKED FOR ROLE]' : null,
              };
            })
          : fields;

        const maskedPayload = structuredClone(run.structured_payload);
        if (maskPii && maskedPayload && typeof maskedPayload === 'object') {
          const vendorObj = maskedPayload.vendor as Record<string, unknown> | undefined;
          if (vendorObj && typeof vendorObj.tax_id === 'string') {
            vendorObj.tax_id = maskString(vendorObj.tax_id);
          }
        }

        return {
          run: { ...run, structured_payload: maskedPayload },
          fields: maskedFields,
          validations,
          corrections,
          maskPii,
        };
      });

      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  router.get('/documents/:id/export', requireAuth, requireScope('exports:read'), async (req, res, next) => {
    try {
      const format = req.query.format === 'csv' ? 'csv' : 'json';
      const includeUnapproved = req.query.includeUnapproved === 'true';

      const result = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        const docs = await txQuery<{ id: string; original_filename: string; review_status: string }>(
          'SELECT id, original_filename, review_status FROM documents WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
          [req.params.id],
        );
        if (docs.length === 0) throw new NotFoundError('Document not found');

        const runs = await txQuery<{
          id: string;
          schema_version: string;
          structured_payload: Record<string, unknown>;
          validation_summary_status: string;
        }>(
          'SELECT id, schema_version, structured_payload, validation_summary_status FROM extraction_runs WHERE document_id = $1 AND is_current = TRUE LIMIT 1',
          [req.params.id],
        );
        if (runs.length === 0) throw new NotFoundError('No extraction run found');

        return { doc: docs[0], run: runs[0] };
      });

      if (
        result.run.validation_summary_status === 'FAILED' &&
        result.doc.review_status !== 'APPROVED' &&
        !includeUnapproved
      ) {
        throw new ForbiddenError(
          'Export blocked: document failed deterministic validation and has not been approved by an authorized reviewer',
        );
      }

      if (format === 'csv') {
        const payload = result.run.structured_payload;
        const lines = ['field_path,value'];
        for (const [k, v] of Object.entries(payload)) {
          lines.push(`${toCsvCell(k)},${toCsvCell(typeof v === 'object' ? JSON.stringify(v) : v)}`);
        }
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="document-${result.doc.id}.csv"`);
        res.send(lines.join('\n'));
        return;
      }

      res.json({
        documentId: result.doc.id,
        filename: result.doc.original_filename,
        reviewStatus: result.doc.review_status,
        schemaVersion: result.run.schema_version,
        validationStatus: result.run.validation_summary_status,
        data: result.run.structured_payload,
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/documents/:id', requireAuth, requireScope('documents:write'), async (req, res, next) => {
    try {
      if (req.auth!.role !== 'OWNER' && req.auth!.role !== 'ADMIN') {
        throw new ForbiddenError('Only OWNER or ADMIN may delete documents');
      }
      await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        const rows = await txQuery<{ id: string }>(
          'UPDATE documents SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING id',
          [req.params.id],
        );
        if (rows.length === 0) throw new NotFoundError('Document not found');
        await recordAuditLog(txQuery, {
          tenantId: req.auth!.tenantId,
          actorType: req.auth!.actorType,
          actorId: req.auth!.userId ?? req.auth!.apiKeyId ?? 'system',
          action: 'DOCUMENT_SOFT_DELETED',
          resourceType: 'document',
          resourceId: req.params.id,
        });
      });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.get('/jobs', requireAuth, requireScope('documents:read'), async (req, res, next) => {
    try {
      const jobs = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        return txQuery(
          `SELECT j.*, d.original_filename, d.classification_type
           FROM processing_jobs j
           JOIN documents d ON d.id = j.document_id
           ORDER BY j.created_at DESC
           LIMIT 100`,
        );
      });
      res.json({ jobs });
    } catch (err) {
      next(err);
    }
  });

  router.post('/jobs/:jobId/retry', requireAuth, requireScope('documents:write'), async (req, res, next) => {
    try {
      const job = await queue.prepareRetry(req.auth!.tenantId, req.params.jobId);
      const actorId = req.auth!.userId ?? req.auth!.apiKeyId ?? 'system';
      const processed = await orchestrator.processDocument({
        tenantId: req.auth!.tenantId,
        documentId: job.document_id,
        jobId: job.id,
        actorId,
      });
      res.json({ jobId: job.id, status: 'COMPLETED', processed });
    } catch (err) {
      next(err);
    }
  });

  router.post('/jobs/:jobId/cancel', requireAuth, requireScope('documents:write'), async (req, res, next) => {
    try {
      const job = await queue.cancelJob(req.auth!.tenantId, req.params.jobId);
      res.json({ job });
    } catch (err) {
      next(err);
    }
  });

  // Explicit helper endpoint for retention purge execution
  router.post('/retention/purge', requireAuth, requireScope('org:admin'), async (req, res, next) => {
    try {
      if (req.auth!.role !== 'OWNER' && req.auth!.role !== 'ADMIN') {
        throw new ForbiddenError('Only OWNER or ADMIN can trigger retention purge');
      }
      const purged = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        const expired = await txQuery<{ id: string; storage_key: string }>(
          `SELECT id, storage_key FROM documents
           WHERE deleted_at IS NOT NULL OR retention_expires_at <= NOW()`,
        );
        for (const doc of expired) {
          await deps.storage.deleteObject({
            tenantId: req.auth!.tenantId,
            objectKey: doc.storage_key,
          });
          await txQuery('DELETE FROM documents WHERE id = $1', [doc.id]);
        }
        await recordAuditLog(txQuery, {
          tenantId: req.auth!.tenantId,
          actorType: req.auth!.actorType,
          actorId: req.auth!.userId ?? 'system',
          action: 'RETENTION_PURGE_EXECUTED',
          resourceType: 'organization',
          resourceId: req.auth!.tenantId,
          diff: { purgedCount: expired.length },
        });
        return expired.length;
      });
      res.json({ purgedCount: purged });
    } catch (err) {
      next(err);
    }
  });

  // Expose helper to prevent unused ConflictError import warnings
  void ConflictError;

  return router;
}
