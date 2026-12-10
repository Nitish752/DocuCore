import { Router } from 'express';
import { z } from 'zod';
import { generateApiKey } from '../../auth/crypto.ts';
import {
  createAuthMiddleware,
  recordAuditLog,
  requireRole,
  requireScope,
} from '../../auth/middleware.ts';
import type { DatabaseContext } from '../../db/client.ts';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../../lib/errors.ts';
import { runDeterministicValidation } from '../../validation/engine.ts';
import { assertSafeWebhookUrl, type WebhookDispatcher } from '../../webhooks/dispatcher.ts';

const patchFieldsSchema = z.object({
  updates: z.record(z.string(), z.unknown()),
  comment: z.string().max(500).optional(),
  reasonCode: z.string().max(80).optional(),
});

const reviewDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  comment: z.string().max(1000).optional(),
  overrideReasonCode: z.string().max(80).optional(),
});

const createSchemaBody = z.object({
  documentTypeId: z.string().uuid(),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  jsonSchema: z.record(z.string(), z.unknown()),
});

const updateDocTypeSchema = z.object({
  autoApproveMinConfidence: z.number().min(0.5).max(1.0).optional(),
  mandatoryReviewAmountThreshold: z.number().min(0).max(10000000).optional(),
  isActive: z.boolean().optional(),
});

const createApiKeySchema = z.object({
  name: z.string().trim().min(2).max(100),
  scopes: z.array(z.string()).min(1),
});

const createWebhookSchema = z.object({
  url: z.string().url(),
  subscribedEvents: z.array(z.string()).default(['*']),
});

function setNestedPath(obj: Record<string, unknown>, pathExpr: string, value: unknown): void {
  const tokens = pathExpr.replace(/\[(\d+)\]/g, '.$1').split('.');
  for (const t of tokens) {
    if (t === '__proto__' || t === 'constructor' || t === 'prototype') {
      throw new ValidationError('Invalid field path segment');
    }
  }
  let cur: unknown = obj;
  for (let i = 0; i < tokens.length - 1; i++) {
    const key = tokens[i];
    if (cur && typeof cur === 'object') {
      const record = cur as Record<string, unknown>;
      if (
        !Object.prototype.hasOwnProperty.call(record, key) ||
        record[key] === null ||
        record[key] === undefined ||
        typeof record[key] !== 'object'
      ) {
        record[key] = /^\d+$/.test(tokens[i + 1]) ? [] : {};
      }
      cur = record[key];
    }
  }
  const last = tokens[tokens.length - 1];
  if (cur && typeof cur === 'object') {
    (cur as Record<string, unknown>)[last] = value;
  }
}

function getNestedPath(obj: Record<string, unknown>, pathExpr: string): unknown {
  const tokens = pathExpr.replace(/\[(\d+)\]/g, '.$1').split('.');
  let cur: unknown = obj;
  for (const key of tokens) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return undefined;
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = Object.prototype.hasOwnProperty.call(cur, key)
      ? (cur as Record<string, unknown>)[key]
      : undefined;
  }
  return cur;
}

export function createReviewSchemasAndOpsRouter(deps: {
  db: DatabaseContext;
  webhooks: WebhookDispatcher;
}): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(deps.db);

  // ---------------- HITL Review Queue & Corrections ----------------
  router.get('/reviews/queue', requireAuth, requireScope('documents:read'), async (req, res, next) => {
    try {
      const tasks = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        return txQuery(
          `SELECT rt.*, d.original_filename, d.classification_type, d.review_status,
                  er.overall_confidence, er.validation_summary_status
           FROM review_tasks rt
           JOIN documents d ON d.id = rt.document_id
           JOIN extraction_runs er ON er.id = rt.extraction_run_id
           WHERE d.deleted_at IS NULL
           ORDER BY CASE WHEN rt.decision = 'PENDING' THEN 0 ELSE 1 END,
                    CASE WHEN rt.priority = 'HIGH' THEN 0 ELSE 1 END,
                    rt.created_at DESC
           LIMIT 100`,
        );
      });
      res.json({ tasks });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/documents/:id/fields',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'REVIEWER'),
    async (req, res, next) => {
      try {
        const parsed = patchFieldsSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError('Invalid field update payload');
        }
        const tenantId = req.auth!.tenantId;
        const documentId = req.params.id;
        const userId = req.auth!.userId!;

        const result = await deps.db.withTenantContext(tenantId, async (txQuery) => {
          const docs = await txQuery<{ classification_type: string; duplicate_of_doc_id: string | null }>(
            'SELECT classification_type, duplicate_of_doc_id FROM documents WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
            [documentId],
          );
          if (docs.length === 0) throw new NotFoundError('Document not found');

          const runs = await txQuery<{ id: string; structured_payload: Record<string, unknown> }>(
            'SELECT id, structured_payload FROM extraction_runs WHERE document_id = $1 AND is_current = TRUE LIMIT 1',
            [documentId],
          );
          if (runs.length === 0) throw new NotFoundError('No active extraction run for document');

          const run = runs[0];
          const nextPayload = structuredClone(run.structured_payload ?? {});

          for (const [fieldPath, nextVal] of Object.entries(parsed.data.updates)) {
            const safeVal = nextVal === undefined ? null : nextVal;
            const origVal = getNestedPath(nextPayload, fieldPath) ?? null;
            setNestedPath(nextPayload, fieldPath, safeVal);

            await txQuery(
              `INSERT INTO field_corrections (
                 tenant_id, document_id, extraction_run_id, field_path,
                 original_value, corrected_value, reason_code, comment, corrected_by
               ) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9)`,
              [
                tenantId,
                documentId,
                run.id,
                fieldPath,
                JSON.stringify(origVal),
                JSON.stringify(safeVal),
                parsed.data.reasonCode ?? 'REVIEWER_EDIT',
                parsed.data.comment ?? null,
                userId,
              ],
            );

            await txQuery(
              `UPDATE extracted_fields
               SET normalized_value = $1::jsonb,
                   raw_value = $2,
                   review_state = 'CORRECTED'
               WHERE extraction_run_id = $3 AND field_path = $4`,
              [JSON.stringify(safeVal), safeVal === null ? null : String(safeVal), run.id, fieldPath],
            );
          }

          const validationSummary = runDeterministicValidation({
            docType: docs[0].classification_type,
            payload: nextPayload,
            duplicates: { duplicateFileDocId: docs[0].duplicate_of_doc_id },
          });

          await txQuery(
            `UPDATE extraction_runs
             SET structured_payload = $1::jsonb, validation_summary_status = $2
             WHERE id = $3`,
            [JSON.stringify(nextPayload), validationSummary.summaryStatus, run.id],
          );

          await txQuery('DELETE FROM validation_results WHERE extraction_run_id = $1', [run.id]);
          for (const vr of validationSummary.results) {
            await txQuery(
              `INSERT INTO validation_results (
                 tenant_id, extraction_run_id, rule_id, rule_name, severity,
                 passed, affected_fields, message, details_jsonb
               ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb)`,
              [
                tenantId,
                run.id,
                vr.ruleId,
                vr.ruleName,
                vr.severity,
                vr.passed,
                JSON.stringify(vr.affectedFields),
                vr.message,
                JSON.stringify(vr.details ?? {}),
              ],
            );
          }

          await recordAuditLog(txQuery, {
            tenantId,
            actorType: 'USER',
            actorId: userId,
            action: 'EXTRACTED_FIELDS_CORRECTED',
            resourceType: 'document',
            resourceId: documentId,
            diff: { updatedFields: Object.keys(parsed.data.updates) },
          });

          return {
            structuredPayload: nextPayload,
            validationSummary,
          };
        });

        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/documents/:id/review/decision',
    requireAuth,
    requireRole('OWNER', 'ADMIN', 'REVIEWER'),
    async (req, res, next) => {
      try {
        const parsed = reviewDecisionSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new ValidationError('Invalid review decision payload');
        }
        const tenantId = req.auth!.tenantId;
        const documentId = req.params.id;
        const userId = req.auth!.userId!;

        const outcome = await deps.db.withTenantContext(tenantId, async (txQuery) => {
          const runs = await txQuery<{ id: string; validation_summary_status: string }>(
            'SELECT id, validation_summary_status FROM extraction_runs WHERE document_id = $1 AND is_current = TRUE LIMIT 1',
            [documentId],
          );
          if (runs.length === 0) throw new NotFoundError('Document extraction not found');
          const run = runs[0];

          if (
            parsed.data.decision === 'APPROVED' &&
            run.validation_summary_status === 'FAILED' &&
            !parsed.data.overrideReasonCode?.trim()
          ) {
            throw new ConflictError(
              'Document has failing deterministic rules; provide overrideReasonCode to explicitly override or correct fields first',
            );
          }

          await txQuery('UPDATE documents SET review_status = $1 WHERE id = $2', [
            parsed.data.decision,
            documentId,
          ]);

          await txQuery(
            `UPDATE review_tasks
             SET decision = $1, decision_comment = $2, override_reason_code = $3,
                 reviewed_by = $4, reviewed_at = NOW()
             WHERE document_id = $5 AND decision = 'PENDING'`,
            [
              parsed.data.decision,
              parsed.data.comment ?? null,
              parsed.data.overrideReasonCode ?? null,
              userId,
              documentId,
            ],
          );

          await recordAuditLog(txQuery, {
            tenantId,
            actorType: 'USER',
            actorId: userId,
            action: `DOCUMENT_${parsed.data.decision}`,
            resourceType: 'document',
            resourceId: documentId,
            diff: {
              decision: parsed.data.decision,
              overrideReasonCode: parsed.data.overrideReasonCode ?? null,
              comment: parsed.data.comment ?? null,
            },
          });

          return { documentId, reviewStatus: parsed.data.decision };
        });

        await deps.webhooks.emitEvent({
          tenantId,
          eventType:
            parsed.data.decision === 'APPROVED' ? 'document.approved' : 'document.rejected',
          payload: outcome,
        });

        res.json(outcome);
      } catch (err) {
        next(err);
      }
    },
  );

  // ---------------- Document Types & Versioned Schemas ----------------
  router.get('/document-types', requireAuth, requireScope('schemas:read'), async (req, res, next) => {
    try {
      const types = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        return txQuery('SELECT * FROM document_types ORDER BY key ASC');
      });
      res.json({ documentTypes: types });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/document-types/:id',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req, res, next) => {
      try {
        const parsed = updateDocTypeSchema.safeParse(req.body);
        if (!parsed.success) throw new ValidationError('Invalid document type update payload');

        const updated = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
          const rows = await txQuery(
            `UPDATE document_types
             SET auto_approve_min_confidence = COALESCE($1, auto_approve_min_confidence),
                 mandatory_review_amount_threshold = COALESCE($2, mandatory_review_amount_threshold),
                 is_active = COALESCE($3, is_active)
             WHERE id = $4 RETURNING *`,
            [
              parsed.data.autoApproveMinConfidence?.toFixed(3) ?? null,
              parsed.data.mandatoryReviewAmountThreshold?.toFixed(2) ?? null,
              parsed.data.isActive ?? null,
              req.params.id,
            ],
          );
          if (rows.length === 0) throw new NotFoundError('Document type not found');
          return rows[0];
        });
        res.json({ documentType: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/schemas', requireAuth, requireScope('schemas:read'), async (req, res, next) => {
    try {
      const schemas = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        return txQuery(
          `SELECT es.*, dt.key AS document_type_key, dt.display_name AS document_type_name
           FROM extraction_schemas es
           JOIN document_types dt ON dt.id = es.document_type_id
           ORDER BY dt.key ASC, es.created_at DESC`,
        );
      });
      res.json({ schemas });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/schemas',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req, res, next) => {
      try {
        const parsed = createSchemaBody.safeParse(req.body);
        if (!parsed.success) throw new ValidationError('Invalid schema definition payload');

        const created = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
          const rows = await txQuery(
            `INSERT INTO extraction_schemas (tenant_id, document_type_id, version, json_schema)
             VALUES ($1, $2, $3, $4::jsonb)
             RETURNING *`,
            [
              req.auth!.tenantId,
              parsed.data.documentTypeId,
              parsed.data.version,
              JSON.stringify(parsed.data.jsonSchema),
            ],
          );
          return rows[0];
        });
        res.status(201).json({ schema: created });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/schemas/:id/publish',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req, res, next) => {
      try {
        const published = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
          const rows = await txQuery(
            `UPDATE extraction_schemas
             SET is_published = TRUE, is_immutable = TRUE, published_at = NOW()
             WHERE id = $1 RETURNING *`,
            [req.params.id],
          );
          if (rows.length === 0) throw new NotFoundError('Schema not found');
          await recordAuditLog(txQuery, {
            tenantId: req.auth!.tenantId,
            actorType: 'USER',
            actorId: req.auth!.userId!,
            action: 'SCHEMA_PUBLISHED',
            resourceType: 'extraction_schema',
            resourceId: req.params.id,
          });
          return rows[0];
        });
        res.json({ schema: published });
      } catch (err) {
        next(err);
      }
    },
  );

  // ---------------- API Keys, Webhooks & Usage Analytics ----------------
  router.get('/api-keys', requireAuth, requireRole('OWNER', 'ADMIN'), async (req, res, next) => {
    try {
      const keys = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        return txQuery(
          'SELECT id, name, key_prefix, scopes, expires_at, revoked_at, created_at FROM api_keys ORDER BY created_at DESC',
        );
      });
      res.json({ apiKeys: keys });
    } catch (err) {
      next(err);
    }
  });

  router.post('/api-keys', requireAuth, requireRole('OWNER', 'ADMIN'), async (req, res, next) => {
    try {
      const parsed = createApiKeySchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid API key payload');

      const { rawKey, keyPrefix, keyHash } = generateApiKey();
      const record = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        const rows = await txQuery(
          `INSERT INTO api_keys (tenant_id, name, key_prefix, key_hash, scopes, created_by)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6)
           RETURNING id, name, key_prefix, scopes, created_at`,
          [
            req.auth!.tenantId,
            parsed.data.name,
            keyPrefix,
            keyHash,
            JSON.stringify(parsed.data.scopes),
            req.auth!.userId!,
          ],
        );
        await recordAuditLog(txQuery, {
          tenantId: req.auth!.tenantId,
          actorType: 'USER',
          actorId: req.auth!.userId!,
          action: 'API_KEY_CREATED',
          resourceType: 'api_key',
          resourceId: (rows[0] as { id: string }).id,
          diff: { name: parsed.data.name, scopes: parsed.data.scopes },
        });
        return rows[0];
      });

      res.status(201).json({ apiKey: record, rawKey });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/api-keys/:id', requireAuth, requireRole('OWNER', 'ADMIN'), async (req, res, next) => {
    try {
      await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        const rows = await txQuery(
          'UPDATE api_keys SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL RETURNING id',
          [req.params.id],
        );
        if (rows.length === 0) throw new NotFoundError('API key not found');
      });
      res.status(204).end();
    } catch (err) {
      next(err);
    }
  });

  router.get('/webhooks', requireAuth, requireRole('OWNER', 'ADMIN'), async (req, res, next) => {
    try {
      const endpoints = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        return txQuery(
          'SELECT id, url, subscribed_events, is_active, created_at FROM webhook_endpoints ORDER BY created_at DESC',
        );
      });
      const deliveries = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        return txQuery(
          'SELECT id, endpoint_id, event_type, attempt_count, http_status, status, last_error, created_at FROM webhook_deliveries ORDER BY created_at DESC LIMIT 50',
        );
      });
      res.json({ endpoints, deliveries });
    } catch (err) {
      next(err);
    }
  });

  router.post('/webhooks', requireAuth, requireRole('OWNER', 'ADMIN'), async (req, res, next) => {
    try {
      const parsed = createWebhookSchema.safeParse(req.body);
      if (!parsed.success) throw new ValidationError('Invalid webhook endpoint payload');
      await assertSafeWebhookUrl(parsed.data.url);

      const secret = `whsec_${cryptoRandomSecret()}`;
      const endpoint = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        const rows = await txQuery(
          `INSERT INTO webhook_endpoints (tenant_id, url, signing_secret, subscribed_events)
           VALUES ($1, $2, $3, $4::jsonb)
           RETURNING id, url, subscribed_events, is_active, created_at`,
          [
            req.auth!.tenantId,
            parsed.data.url,
            secret,
            JSON.stringify(parsed.data.subscribedEvents),
          ],
        );
        return rows[0];
      });
      res.status(201).json({ endpoint, signingSecret: secret });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/webhooks/deliveries/:deliveryId/replay',
    requireAuth,
    requireRole('OWNER', 'ADMIN'),
    async (req, res, next) => {
      try {
        const result = await deps.webhooks.replayDelivery(req.auth!.tenantId, req.params.deliveryId);
        res.json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get('/usage', requireAuth, requireScope('documents:read'), async (req, res, next) => {
    try {
      const metrics = await deps.db.withTenantContext(req.auth!.tenantId, async (txQuery) => {
        const ledger = await txQuery('SELECT * FROM usage_ledger ORDER BY period_month DESC LIMIT 12');
        const statusCounts = await txQuery<{ review_status: string; count: string }>(
          `SELECT review_status, COUNT(*)::text AS count
           FROM documents WHERE deleted_at IS NULL GROUP BY review_status`,
        );
        const correctionCount = await txQuery<{ count: string }>(
          'SELECT COUNT(*)::text AS count FROM field_corrections',
        );
        const avgLatency = await txQuery<{ avg_ms: string | null }>(
          `SELECT ROUND(AVG(duration_ms))::text AS avg_ms FROM job_stage_runs WHERE status = 'COMPLETED'`,
        );
        return {
          ledger,
          statusCounts,
          correctionCount: Number(correctionCount[0]?.count ?? 0),
          avgStageDurationMs: Number(avgLatency[0]?.avg_ms ?? 0),
        };
      });
      res.json(metrics);
    } catch (err) {
      next(err);
    }
  });

  // Unused import guard
  void ForbiddenError;

  return router;
}

function cryptoRandomSecret(): string {
  const bytes = new Uint8Array(24);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
