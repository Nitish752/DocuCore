import crypto from 'node:crypto';
import type { FieldValueOrigin, ReviewStatus } from '../../shared/types.ts';
import { recordAuditLog } from '../auth/middleware.ts';
import { computeCalibratedConfidence } from '../calibration/calibrator.ts';
import type { DatabaseContext } from '../db/client.ts';
import { DeterministicLayoutExtractionAdapter } from '../extraction/deterministic-layout-adapter.ts';
import { GeminiExtractionAdapter, hasConfiguredGeminiKey } from '../extraction/gemini-adapter.ts';
import type { ExtractionOutput, ExtractionProvider } from '../extraction/types.ts';
import { AppError } from '../lib/errors.ts';
import type { Logger } from '../lib/logger.ts';
import type { DocumentLayoutIR, OcrProvider } from '../ocr/types.ts';
import { PgDurableJobQueue } from '../providers/pg-queue.ts';
import type { StorageProvider } from '../providers/storage.ts';
import { runDeterministicValidation, type ValidationExecutionSummary } from '../validation/engine.ts';
import { locateEvidenceInLayout } from '../validation/evidence-matcher.ts';
import {
  normalizeCurrencyCode,
  normalizeDecimalString,
  normalizeIsoDate,
  normalizeQuantityString,
} from '../validation/normalizer.ts';
import type { WebhookDispatcher } from '../webhooks/dispatcher.ts';

export interface PipelineDependencies {
  db: DatabaseContext;
  storage: StorageProvider;
  ocr: OcrProvider;
  logger: Logger;
  webhooks?: WebhookDispatcher;
  extractionProvider?: ExtractionProvider;
}

export interface PipelineExecutionResult {
  documentId: string;
  jobId: string;
  extractionRunId: string;
  docType: string;
  reviewStatus: ReviewStatus;
  overallConfidence: number;
  validationSummary: ValidationExecutionSummary;
}

function flattenPayloadLeafFields(
  payload: Record<string, unknown>,
  prefix = '',
): Array<{ fieldPath: string; value: unknown }> {
  const out: Array<{ fieldPath: string; value: unknown }> = [];
  for (const [key, val] of Object.entries(payload)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (Array.isArray(val)) {
      val.forEach((item, idx) => {
        if (item && typeof item === 'object') {
          out.push(...flattenPayloadLeafFields(item as Record<string, unknown>, `${path}[${idx}]`));
        } else {
          out.push({ fieldPath: `${path}[${idx}]`, value: item });
        }
      });
    } else if (val && typeof val === 'object') {
      out.push(...flattenPayloadLeafFields(val as Record<string, unknown>, path));
    } else {
      out.push({ fieldPath: path, value: val });
    }
  }
  return out;
}

function normalizeExtractedPayload(
  docType: string,
  raw: Record<string, unknown>,
  fullText: string,
): Record<string, unknown> {
  const copy: Record<string, unknown> = structuredClone(raw);

  if (docType === 'invoice') {
    copy.invoice_date = normalizeIsoDate(copy.invoice_date) ?? copy.invoice_date ?? null;
    copy.due_date = normalizeIsoDate(copy.due_date) ?? copy.due_date ?? null;
    copy.currency = normalizeCurrencyCode(copy.currency, fullText) ?? copy.currency ?? null;
    copy.subtotal_amount = normalizeDecimalString(copy.subtotal_amount);
    copy.tax_amount = normalizeDecimalString(copy.tax_amount);
    copy.discount_amount = normalizeDecimalString(copy.discount_amount);
    copy.shipping_amount = normalizeDecimalString(copy.shipping_amount);
    copy.total_amount = normalizeDecimalString(copy.total_amount);
  } else if (docType === 'receipt') {
    copy.transaction_date = normalizeIsoDate(copy.transaction_date) ?? copy.transaction_date ?? null;
    copy.currency = normalizeCurrencyCode(copy.currency, fullText) ?? copy.currency ?? null;
    copy.subtotal_amount = normalizeDecimalString(copy.subtotal_amount);
    copy.tax_amount = normalizeDecimalString(copy.tax_amount);
    copy.total_amount = normalizeDecimalString(copy.total_amount);
  } else if (docType === 'purchase_order') {
    copy.issue_date = normalizeIsoDate(copy.issue_date) ?? copy.issue_date ?? null;
    copy.delivery_date = normalizeIsoDate(copy.delivery_date) ?? copy.delivery_date ?? null;
    copy.currency = normalizeCurrencyCode(copy.currency, fullText) ?? copy.currency ?? null;
    copy.subtotal_amount = normalizeDecimalString(copy.subtotal_amount);
    copy.tax_amount = normalizeDecimalString(copy.tax_amount);
    copy.total_amount = normalizeDecimalString(copy.total_amount);
  } else if (docType === 'contract') {
    copy.effective_date = normalizeIsoDate(copy.effective_date) ?? copy.effective_date ?? null;
    copy.expiry_date = normalizeIsoDate(copy.expiry_date) ?? copy.expiry_date ?? null;
  }

  if (Array.isArray(copy.line_items)) {
    copy.line_items = (copy.line_items as Array<Record<string, unknown>>).map((item, idx) => ({
      ...item,
      line_number: item.line_number ?? idx + 1,
      quantity: normalizeQuantityString(item.quantity),
      unit_price: normalizeDecimalString(item.unit_price),
      line_total: normalizeDecimalString(item.line_total),
    }));
  }

  return copy;
}

export class DocumentPipelineOrchestrator {
  private readonly deps: PipelineDependencies;
  private readonly queue: PgDurableJobQueue;

  constructor(deps: PipelineDependencies) {
    this.deps = deps;
    this.queue = new PgDurableJobQueue(deps.db);
  }

  private selectExtractor(mode?: string): ExtractionProvider {
    if (this.deps.extractionProvider) {
      return this.deps.extractionProvider;
    }
    if (mode === 'gemini' && hasConfiguredGeminiKey()) {
      return new GeminiExtractionAdapter();
    }
    return new DeterministicLayoutExtractionAdapter();
  }

  public async processDocument(params: {
    tenantId: string;
    documentId: string;
    jobId: string;
    actorId: string;
    docTypeHint?: string;
    extractionMode?: 'auto' | 'deterministic' | 'gemini';
  }): Promise<PipelineExecutionResult> {
    const { tenantId, documentId, jobId, actorId } = params;

    try {
      const docMeta = await this.deps.db.withTenantContext(tenantId, async (txQuery) => {
        const docs = await txQuery<{
          id: string;
          storage_key: string;
          mime_type: string;
          sha256_hash: string;
          is_duplicate: boolean;
          duplicate_of_doc_id: string | null;
        }>('SELECT id, storage_key, mime_type, sha256_hash, is_duplicate, duplicate_of_doc_id FROM documents WHERE id = $1 LIMIT 1', [
          documentId,
        ]);
        if (docs.length === 0) {
          throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');
        }
        await this.queue.updateJobState(txQuery, {
          jobId,
          status: 'RUNNING',
          currentStage: 'OCR_AND_LAYOUT',
          attemptIncrement: true,
          markStarted: true,
        });
        return docs[0];
      });

      const rawBuffer = await this.deps.storage.getObject({
        tenantId,
        objectKey: docMeta.storage_key,
      });

      // STAGE 4: OCR & Layout
      const ocrStart = Date.now();
      const layout: DocumentLayoutIR = await this.deps.ocr.parseDocument({
        buffer: rawBuffer,
        mimeType: docMeta.mime_type,
      });
      const ocrDuration = Date.now() - ocrStart;

      await this.deps.db.withTenantContext(tenantId, async (txQuery) => {
        await txQuery('DELETE FROM document_pages WHERE document_id = $1', [documentId]);
        for (const page of layout.pages) {
          await txQuery(
            `INSERT INTO document_pages (
               tenant_id, document_id, page_number, is_digital_text, rotation_applied_deg,
               width_px, height_px, ocr_text, layout_ir_jsonb, ocr_mean_confidence
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
            [
              tenantId,
              documentId,
              page.pageNumber,
              page.isDigitalText,
              page.rotationAppliedDeg,
              page.width,
              page.height,
              page.text,
              JSON.stringify(page),
              page.meanConfidence.toFixed(4),
            ],
          );
        }

        await txQuery(
          `UPDATE documents
           SET page_count = $1, detected_language = $2, ingestion_status = 'OCR_COMPLETED'
           WHERE id = $3`,
          [layout.pageCount, layout.detectedLanguage, documentId],
        );

        await this.queue.recordStageCheckpoint(txQuery, {
          tenantId,
          jobId,
          stageName: 'OCR_AND_LAYOUT',
          attemptNumber: 1,
          status: 'COMPLETED',
          inputHash: docMeta.sha256_hash,
          providerName: layout.engineName,
          durationMs: ocrDuration,
        });

        await this.queue.updateJobState(txQuery, {
          jobId,
          status: 'RUNNING',
          currentStage: 'CLASSIFY_AND_EXTRACT',
        });
      });

      // STAGE 5: Classification & Extraction
      const extStart = Date.now();
      const chosenMode =
        params.extractionMode === 'gemini' || (params.extractionMode === 'auto' && hasConfiguredGeminiKey())
          ? 'gemini'
          : 'deterministic';
      const extractor = this.selectExtractor(chosenMode);
      const extraction: ExtractionOutput = await extractor.extractDocument({
        layout,
        rawBuffer,
        mimeType: docMeta.mime_type,
        docTypeHint: params.docTypeHint,
      });
      const extDuration = Date.now() - extStart;

      // STAGE 6: Normalization, Duplicate Lookup, Validation & Confidence Calibration
      const valStart = Date.now();
      const docType = extraction.classification.docType;
      const normalizedPayload = normalizeExtractedPayload(docType, extraction.rawPayload, layout.fullText);

      // Lookup schema + duplicate business invoice inside tenant RLS context
      const postValidation = await this.deps.db.withTenantContext(tenantId, async (txQuery) => {
        const schemaLookupKey = docType === 'unknown' ? 'invoice' : docType;
        const schemaRows = await txQuery<{
          schema_id: string;
          version: string;
          auto_approve_min_confidence: string;
          mandatory_review_amount_threshold: string;
        }>(
          `SELECT es.id AS schema_id, es.version,
                  dt.auto_approve_min_confidence, dt.mandatory_review_amount_threshold
           FROM extraction_schemas es
           JOIN document_types dt ON dt.id = es.document_type_id
           WHERE dt.key = $1 AND es.is_published = TRUE
           ORDER BY es.published_at DESC
           LIMIT 1`,
          [schemaLookupKey],
        );

        const activeSchema = schemaRows[0];
        if (!activeSchema) {
          throw new AppError(500, 'SCHEMA_NOT_SEEDED', `No published schema found for ${schemaLookupKey}`);
        }

        let duplicateBusinessDocId: string | null = null;
        if (docType === 'invoice') {
          const invNum = normalizedPayload.invoice_number as string | null;
          const totalAmt = normalizedPayload.total_amount as string | null;
          const vendorName = ((normalizedPayload.vendor as Record<string, unknown> | undefined)?.name ??
            null) as string | null;

          if (invNum && totalAmt && vendorName) {
            const dupes = await txQuery<{ document_id: string }>(
              `SELECT er.document_id
               FROM extraction_runs er
               JOIN documents d ON d.id = er.document_id
               WHERE er.is_current = TRUE
                 AND er.document_id <> $1
                 AND d.review_status <> 'REJECTED'
                 AND LOWER(COALESCE(er.structured_payload->>'invoice_number', '')) = LOWER($2)
                 AND COALESCE(er.structured_payload->>'total_amount', '') = $3
                 AND LOWER(COALESCE(er.structured_payload->'vendor'->>'name', '')) = LOWER($4)
               LIMIT 1`,
              [documentId, invNum, totalAmt, vendorName],
            );
            if (dupes.length > 0) {
              duplicateBusinessDocId = dupes[0].document_id;
            }
          }
        }

        const validationSummary = runDeterministicValidation({
          docType,
          payload: normalizedPayload,
          duplicates: {
            duplicateFileDocId: docMeta.duplicate_of_doc_id,
            duplicateBusinessDocId,
          },
        });

        const orgSettingsRows = await txQuery<{ settings_jsonb: Record<string, unknown> }>(
          'SELECT settings_jsonb FROM organizations WHERE id = $1 LIMIT 1',
          [tenantId],
        );
        const stpEnabled = orgSettingsRows[0]?.settings_jsonb?.stpEnabled !== false;
        const minConfThreshold = Number(activeSchema.auto_approve_min_confidence ?? 0.9);
        const mandatoryAmountThreshold = Number(activeSchema.mandatory_review_amount_threshold ?? 10000);

        const leafFields = flattenPayloadLeafFields(normalizedPayload);
        const fieldRecords = leafFields.map((leaf) => {
          const hint = extraction.fieldHints.find((h) => h.fieldPath === leaf.fieldPath);
          const hasValue = leaf.value !== null && leaf.value !== undefined && String(leaf.value).trim() !== '';
          const isOrdinalLineNo = leaf.fieldPath.endsWith('.line_number');
          const valueOrigin: FieldValueOrigin =
            hint?.valueOrigin ??
            (isOrdinalLineNo && hasValue ? 'INFERRED' : hasValue ? 'EXTRACTED' : 'MISSING');
          const evidence =
            hasValue && !isOrdinalLineNo
              ? locateEvidenceInLayout(layout, leaf.value, hint?.supportingText, hint?.sourcePage)
              : {
                  sourcePage: isOrdinalLineNo ? (layout.pages[0]?.pageNumber ?? 1) : null,
                  supportingText: null,
                  bboxNorm: null,
                  groundingScore: isOrdinalLineNo ? 1.0 : 0,
                };

          const pageOcrConf =
            evidence.sourcePage && layout.pages[evidence.sourcePage - 1]
              ? layout.pages[evidence.sourcePage - 1].meanConfidence
              : layout.pages[0]?.meanConfidence ?? 0;

          const failedRule = validationSummary.results.find(
            (r) => !r.passed && r.affectedFields.includes(leaf.fieldPath),
          );
          const detSupport = failedRule ? (failedRule.severity === 'ERROR' ? 0.0 : 0.45) : 1.0;

          const calibrated = computeCalibratedConfidence({
            ocrConfidence: pageOcrConf,
            groundingScore: evidence.groundingScore,
            normalizationClean: hasValue,
            deterministicSupport: detSupport,
            valueOrigin: isOrdinalLineNo ? 'EXTRACTED' : valueOrigin,
          });

          return {
            fieldPath: leaf.fieldPath,
            rawValue: hasValue ? String(leaf.value) : null,
            normalizedValue: hasValue ? leaf.value : null,
            valueOrigin,
            calibratedConfidence: calibrated.calibratedConfidence,
            rawSignals: {
              ocrConfidence: pageOcrConf,
              groundingScore: evidence.groundingScore,
              deterministicSupport: detSupport,
              rawScore: calibrated.rawScore,
            },
            sourcePage: evidence.sourcePage,
            supportingText: evidence.supportingText,
            bboxNorm: evidence.bboxNorm,
            extractionMethod: `${extraction.providerName}:${extraction.modelName}`,
            validationStatus: failedRule
              ? failedRule.severity === 'ERROR'
                ? 'ERROR'
                : 'WARNING'
              : 'VALID',
          };
        });

        const presentFields = fieldRecords.filter((f) => f.valueOrigin !== 'MISSING');
        const overallConfidence =
          presentFields.length > 0
            ? Number(
                (
                  presentFields.reduce((acc, f) => acc + f.calibratedConfidence, 0) /
                  presentFields.length
                ).toFixed(4),
              )
            : 0;

        const totalNumeric = Number(normalizedPayload.total_amount ?? 0);
        const anyLowConf = presentFields.some(
          (f) => !f.fieldPath.endsWith('.line_number') && f.calibratedConfidence < minConfThreshold,
        );
        const triggers: string[] = [];

        if (docType === 'unknown') triggers.push('Unknown document classification');
        if (validationSummary.hasBlockingErrors) triggers.push('Blocking deterministic validation failure');
        if (duplicateBusinessDocId || docMeta.is_duplicate) triggers.push('Potential duplicate document');
        if (mandatoryAmountThreshold > 0 && Number.isFinite(totalNumeric) && totalNumeric >= mandatoryAmountThreshold) {
          triggers.push(`Total >= mandatory review threshold (${mandatoryAmountThreshold})`);
        }
        if (validationSummary.hasWarnings) triggers.push('Validation warning requires verification');
        if (anyLowConf) triggers.push(`Field confidence below threshold (${minConfThreshold})`);

        let reviewStatus: ReviewStatus;
        if (
          docType === 'unknown' ||
          validationSummary.hasBlockingErrors ||
          Boolean(duplicateBusinessDocId) ||
          (mandatoryAmountThreshold > 0 && Number.isFinite(totalNumeric) && totalNumeric >= mandatoryAmountThreshold)
        ) {
          reviewStatus = 'MANDATORY_REVIEW';
        } else if (validationSummary.hasWarnings || anyLowConf || !stpEnabled) {
          reviewStatus = 'NEEDS_REVIEW';
        } else {
          reviewStatus = 'AUTO_APPROVED';
        }

        // Persist extraction_run & mark previous runs non-current
        await txQuery('UPDATE extraction_runs SET is_current = FALSE WHERE document_id = $1', [
          documentId,
        ]);

        const runRows = await txQuery<{ id: string }>(
          `INSERT INTO extraction_runs (
             tenant_id, document_id, job_id, schema_id, schema_version,
             structured_payload, overall_confidence, validation_summary_status, is_current
           ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, TRUE)
           RETURNING id`,
          [
            tenantId,
            documentId,
            jobId,
            activeSchema.schema_id,
            activeSchema.version,
            JSON.stringify(normalizedPayload),
            overallConfidence.toFixed(4),
            validationSummary.summaryStatus,
          ],
        );
        const extractionRunId = runRows[0].id;

        for (const f of fieldRecords) {
          await txQuery(
            `INSERT INTO extracted_fields (
               tenant_id, extraction_run_id, field_path, raw_value, normalized_value,
               value_origin, calibrated_confidence, raw_signals_jsonb, source_page,
               supporting_text, bbox_norm, extraction_method, validation_status
             ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8::jsonb, $9, $10, $11::jsonb, $12, $13)`,
            [
              tenantId,
              extractionRunId,
              f.fieldPath,
              f.rawValue,
              JSON.stringify(f.normalizedValue),
              f.valueOrigin,
              f.calibratedConfidence.toFixed(4),
              JSON.stringify(f.rawSignals),
              f.sourcePage,
              f.supportingText,
              JSON.stringify(f.bboxNorm),
              f.extractionMethod,
              f.validationStatus,
            ],
          );
        }

        for (const vr of validationSummary.results) {
          await txQuery(
            `INSERT INTO validation_results (
               tenant_id, extraction_run_id, rule_id, rule_name, severity,
               passed, affected_fields, message, details_jsonb
             ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9::jsonb)`,
            [
              tenantId,
              extractionRunId,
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

        if (reviewStatus !== 'AUTO_APPROVED') {
          await txQuery(
            `INSERT INTO review_tasks (
               tenant_id, document_id, extraction_run_id, priority, trigger_reasons, decision
             ) VALUES ($1, $2, $3, $4, $5::jsonb, 'PENDING')`,
            [
              tenantId,
              documentId,
              extractionRunId,
              reviewStatus === 'MANDATORY_REVIEW' ? 'HIGH' : 'NORMAL',
              JSON.stringify(triggers),
            ],
          );
        }

        await txQuery(
          `UPDATE documents
           SET classification_type = $1,
               classification_subtype = $2,
               classification_confidence = $3,
               review_status = $4,
               ingestion_status = 'PROCESSED'
           WHERE id = $5`,
          [
            docType,
            extraction.classification.subtype,
            extraction.classification.confidence.toFixed(4),
            reviewStatus,
            documentId,
          ],
        );

        const periodMonth = new Date().toISOString().slice(0, 7);
        const ocrPageCount = layout.pages.filter((p) => !p.isDigitalText).length;
        await txQuery(
          `INSERT INTO usage_ledger (
             tenant_id, period_month, documents_ingested, pages_ingested, ocr_pages,
             llm_tokens_in, llm_tokens_out, estimated_ai_cost_usd
           ) VALUES ($1, $2, 1, $3, $4, $5, $6, $7)
           ON CONFLICT (tenant_id, period_month) DO UPDATE SET
             documents_ingested = usage_ledger.documents_ingested + 1,
             pages_ingested = usage_ledger.pages_ingested + EXCLUDED.pages_ingested,
             ocr_pages = usage_ledger.ocr_pages + EXCLUDED.ocr_pages,
             llm_tokens_in = usage_ledger.llm_tokens_in + EXCLUDED.llm_tokens_in,
             llm_tokens_out = usage_ledger.llm_tokens_out + EXCLUDED.llm_tokens_out,
             estimated_ai_cost_usd = usage_ledger.estimated_ai_cost_usd + EXCLUDED.estimated_ai_cost_usd`,
          [
            tenantId,
            periodMonth,
            layout.pageCount,
            ocrPageCount,
            extraction.tokensIn,
            extraction.tokensOut,
            extraction.estimatedCostUsd,
          ],
        );

        await this.queue.recordStageCheckpoint(txQuery, {
          tenantId,
          jobId,
          stageName: 'CLASSIFY_AND_EXTRACT',
          attemptNumber: 1,
          status: 'COMPLETED',
          inputHash: crypto.createHash('sha256').update(layout.fullText).digest('hex'),
          providerName: extraction.providerName,
          modelName: extraction.modelName,
          tokensIn: extraction.tokensIn,
          tokensOut: extraction.tokensOut,
          estimatedCostUsd: extraction.estimatedCostUsd,
          durationMs: extDuration,
        });

        await this.queue.recordStageCheckpoint(txQuery, {
          tenantId,
          jobId,
          stageName: 'NORMALIZE_VALIDATE_CALIBRATE',
          attemptNumber: 1,
          status: 'COMPLETED',
          inputHash: extractionRunId,
          outputRef: extractionRunId,
          durationMs: Date.now() - valStart,
        });

        await this.queue.updateJobState(txQuery, {
          jobId,
          status: 'COMPLETED',
          currentStage: 'COMPLETED',
          markCompleted: true,
        });

        await recordAuditLog(txQuery, {
          tenantId,
          actorType: 'SYSTEM',
          actorId,
          action: 'DOCUMENT_PROCESSED',
          resourceType: 'document',
          resourceId: documentId,
          diff: {
            docType,
            reviewStatus,
            validationSummary: validationSummary.summaryStatus,
            overallConfidence,
          },
        });

        return {
          extractionRunId,
          reviewStatus,
          overallConfidence,
          validationSummary,
        };
      });

      if (this.deps.webhooks) {
        const eventType =
          postValidation.reviewStatus === 'AUTO_APPROVED'
            ? 'document.processed'
            : 'document.needs_review';
        await this.deps.webhooks.emitEvent({
          tenantId,
          eventType,
          payload: {
            documentId,
            extractionRunId: postValidation.extractionRunId,
            docType,
            reviewStatus: postValidation.reviewStatus,
            overallConfidence: postValidation.overallConfidence,
          },
        });
      }

      return {
        documentId,
        jobId,
        extractionRunId: postValidation.extractionRunId,
        docType,
        reviewStatus: postValidation.reviewStatus,
        overallConfidence: postValidation.overallConfidence,
        validationSummary: postValidation.validationSummary,
      };
    } catch (err) {
      const code = err instanceof AppError ? err.code : 'PIPELINE_ERROR';
      const msg = err instanceof Error ? err.message : 'Unexpected processing failure';
      await this.deps.db.withTenantContext(tenantId, async (txQuery) => {
        await this.queue.updateJobState(txQuery, {
          jobId,
          status: 'FAILED',
          currentStage: 'FAILED',
          errorCode: code,
          errorMessage: msg,
          markCompleted: true,
        });
        await txQuery(`UPDATE documents SET ingestion_status = 'FAILED' WHERE id = $1`, [documentId]);
      });
      throw err;
    }
  }
}
