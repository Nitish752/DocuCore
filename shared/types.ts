export const RBAC_ROLES = ['OWNER', 'ADMIN', 'REVIEWER', 'ANALYST', 'VIEWER'] as const;
export type RbacRole = (typeof RBAC_ROLES)[number];

export const JOB_STATUSES = [
  'QUEUED',
  'RUNNING',
  'RETRYING',
  'COMPLETED',
  'PARTIAL',
  'FAILED',
  'CANCELLED',
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const REVIEW_STATUSES = [
  'PENDING',
  'AUTO_APPROVED',
  'NEEDS_REVIEW',
  'MANDATORY_REVIEW',
  'APPROVED',
  'REJECTED',
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const FIELD_VALUE_ORIGINS = ['EXTRACTED', 'INFERRED', 'MISSING', 'ILLEGIBLE'] as const;
export type FieldValueOrigin = (typeof FIELD_VALUE_ORIGINS)[number];

export type ImplementationStatus = 'Implemented' | 'Simulated' | 'Planned' | 'Not Implemented';

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: Array<{ field?: string; ruleId?: string; reason: string }>;
  };
}

export interface SystemHealthResponse {
  status: 'healthy' | 'degraded';
  service: string;
  phase: string;
  timestamp: string;
  database: {
    engine: 'postgres' | 'pglite';
    connected: boolean;
    rlsSupported: boolean;
    migrationApplied: boolean;
  };
  storage: {
    provider: 'local-fs';
    ready: boolean;
  };
  queue: {
    provider: 'pg-boss-interface' | 'local-memory-stub';
    ready: boolean;
  };
}
