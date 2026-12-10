import crypto from 'node:crypto';
import type { JobStatus } from '../../shared/types.ts';

export interface EnqueueJobPayload {
  tenantId: string;
  documentId: string;
  idempotencyKey: string;
  stage: string;
}

export interface QueuedJobRecord {
  jobId: string;
  tenantId: string;
  documentId: string;
  idempotencyKey: string;
  stage: string;
  status: JobStatus;
  createdAt: string;
}

export interface JobQueueProvider {
  readonly providerName: 'pg-boss-interface' | 'local-memory-stub';
  enqueue: (payload: EnqueueJobPayload) => Promise<QueuedJobRecord>;
  getJob: (tenantId: string, jobId: string) => Promise<QueuedJobRecord | null>;
  healthCheck: () => Promise<boolean>;
}

/**
 * Phase 1 local interface implementation backed by in-memory idempotent map.
 * Phase 3 swaps this behind the JobQueueProvider contract with pg-boss on PostgreSQL.
 */
export class LocalMemoryJobQueueStub implements JobQueueProvider {
  public readonly providerName = 'local-memory-stub' as const;
  private readonly jobs = new Map<string, QueuedJobRecord>();
  private readonly idempotencyIndex = new Map<string, string>();

  public async enqueue(payload: EnqueueJobPayload): Promise<QueuedJobRecord> {
    const compositeKey = `${payload.tenantId}:${payload.idempotencyKey}`;
    const existingId = this.idempotencyIndex.get(compositeKey);
    if (existingId) {
      const existing = this.jobs.get(existingId);
      if (existing) {
        return existing;
      }
    }

    const record: QueuedJobRecord = {
      jobId: crypto.randomUUID(),
      tenantId: payload.tenantId,
      documentId: payload.documentId,
      idempotencyKey: payload.idempotencyKey,
      stage: payload.stage,
      status: 'QUEUED',
      createdAt: new Date().toISOString(),
    };

    this.jobs.set(record.jobId, record);
    this.idempotencyIndex.set(compositeKey, record.jobId);
    return record;
  }

  public async getJob(tenantId: string, jobId: string): Promise<QueuedJobRecord | null> {
    const job = this.jobs.get(jobId);
    if (!job || job.tenantId !== tenantId) {
      return null;
    }
    return job;
  }

  public async healthCheck(): Promise<boolean> {
    return true;
  }
}
