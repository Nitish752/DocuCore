import type { JobStatus } from '../../shared/types.ts';
import type { DatabaseContext, TenantQueryFn } from '../db/client.ts';
import { ConflictError, NotFoundError } from '../lib/errors.ts';

export interface ProcessingJobRecord {
  id: string;
  tenant_id: string;
  document_id: string;
  idempotency_key: string;
  status: JobStatus;
  current_stage: string;
  attempt_count: number;
  error_code: string | null;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export class PgDurableJobQueue {
  private readonly db: DatabaseContext;

  constructor(db: DatabaseContext) {
    this.db = db;
  }

  public async enqueueIdempotent(
    txQuery: TenantQueryFn,
    params: {
      tenantId: string;
      documentId: string;
      idempotencyKey: string;
    },
  ): Promise<{ job: ProcessingJobRecord; deduplicated: boolean }> {
    const existing = await txQuery<ProcessingJobRecord>(
      `SELECT * FROM processing_jobs WHERE idempotency_key = $1 LIMIT 1`,
      [params.idempotencyKey],
    );
    if (existing.length > 0) {
      return { job: existing[0], deduplicated: true };
    }

    const inserted = await txQuery<ProcessingJobRecord>(
      `INSERT INTO processing_jobs (tenant_id, document_id, idempotency_key, status, current_stage)
       VALUES ($1, $2, $3, 'QUEUED', 'REGISTERED')
       RETURNING *`,
      [params.tenantId, params.documentId, params.idempotencyKey],
    );

    return { job: inserted[0], deduplicated: false };
  }

  public async recordStageCheckpoint(
    txQuery: TenantQueryFn,
    params: {
      tenantId: string;
      jobId: string;
      stageName: string;
      attemptNumber: number;
      status: 'COMPLETED' | 'FAILED' | 'SKIPPED';
      inputHash: string;
      outputRef?: string;
      providerName?: string;
      modelName?: string;
      tokensIn?: number;
      tokensOut?: number;
      estimatedCostUsd?: number;
      durationMs: number;
      errorDetail?: string;
    },
  ): Promise<void> {
    await txQuery(
      `INSERT INTO job_stage_runs (
         tenant_id, job_id, stage_name, attempt_number, status, input_hash,
         output_ref, provider_name, model_name, tokens_in, tokens_out,
         estimated_cost_usd, duration_ms, error_detail
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        params.tenantId,
        params.jobId,
        params.stageName,
        params.attemptNumber,
        params.status,
        params.inputHash,
        params.outputRef ?? null,
        params.providerName ?? null,
        params.modelName ?? null,
        params.tokensIn ?? 0,
        params.tokensOut ?? 0,
        params.estimatedCostUsd ?? 0,
        params.durationMs,
        params.errorDetail ?? null,
      ],
    );
  }

  public async updateJobState(
    txQuery: TenantQueryFn,
    params: {
      jobId: string;
      status: JobStatus;
      currentStage: string;
      attemptIncrement?: boolean;
      errorCode?: string | null;
      errorMessage?: string | null;
      markStarted?: boolean;
      markCompleted?: boolean;
    },
  ): Promise<void> {
    await txQuery(
      `UPDATE processing_jobs
       SET status = $1,
           current_stage = $2,
           attempt_count = attempt_count + $3,
           error_code = $4,
           error_message = $5,
           started_at = CASE WHEN $6 THEN COALESCE(started_at, NOW()) ELSE started_at END,
           completed_at = CASE WHEN $7 THEN NOW() ELSE completed_at END
       WHERE id = $8`,
      [
        params.status,
        params.currentStage,
        params.attemptIncrement ? 1 : 0,
        params.errorCode ?? null,
        params.errorMessage ?? null,
        Boolean(params.markStarted),
        Boolean(params.markCompleted),
        params.jobId,
      ],
    );
  }

  public async cancelJob(tenantId: string, jobId: string): Promise<ProcessingJobRecord> {
    return this.db.withTenantContext(tenantId, async (txQuery) => {
      const rows = await txQuery<ProcessingJobRecord>(
        'SELECT * FROM processing_jobs WHERE id = $1 LIMIT 1',
        [jobId],
      );
      if (rows.length === 0) {
        throw new NotFoundError('Processing job not found');
      }
      if (rows[0].status === 'COMPLETED') {
        throw new ConflictError('Completed jobs cannot be cancelled');
      }
      const updated = await txQuery<ProcessingJobRecord>(
        `UPDATE processing_jobs
         SET status = 'CANCELLED', completed_at = NOW()
         WHERE id = $1 RETURNING *`,
        [jobId],
      );
      return updated[0];
    });
  }

  public async prepareRetry(tenantId: string, jobId: string): Promise<ProcessingJobRecord> {
    return this.db.withTenantContext(tenantId, async (txQuery) => {
      const rows = await txQuery<ProcessingJobRecord>(
        'SELECT * FROM processing_jobs WHERE id = $1 LIMIT 1',
        [jobId],
      );
      if (rows.length === 0) {
        throw new NotFoundError('Processing job not found');
      }
      if (rows[0].attempt_count >= 5) {
        throw new ConflictError('Maximum bounded retry attempts (5) reached for this job');
      }
      const updated = await txQuery<ProcessingJobRecord>(
        `UPDATE processing_jobs
         SET status = 'RETRYING', error_code = NULL, error_message = NULL, completed_at = NULL
         WHERE id = $1 RETURNING *`,
        [jobId],
      );
      return updated[0];
    });
  }
}
