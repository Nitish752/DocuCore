import type { ImplementationStatus } from './types.ts';

export type WorkspaceGroup =
  | 'Operations'
  | 'Review & Validation'
  | 'Schemas & Automation'
  | 'Governance & System';

export type WorkspaceId =
  | 'dashboard'
  | 'upload'
  | 'library'
  | 'monitor'
  | 'document-detail'
  | 'extraction-results'
  | 'side-by-side'
  | 'human-review'
  | 'validation-results'
  | 'schemas'
  | 'document-types'
  | 'batches'
  | 'api-integrations'
  | 'users-orgs'
  | 'usage-analytics'
  | 'audit-history'
  | 'settings';

export interface WorkspaceMeta {
  id: WorkspaceId;
  label: string;
  group: WorkspaceGroup;
  description: string;
  targetPhase: string;
  shellStatus: ImplementationStatus;
  pipelineStatus: ImplementationStatus;
}

export const WORKSPACES: WorkspaceMeta[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    group: 'Operations',
    description: 'Operational overview, queue status, and verified environment readiness.',
    targetPhase: 'Phases 1–9',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'upload',
    label: 'Document Upload',
    group: 'Operations',
    description: 'Multi-file ingestion with magic-byte validation, SHA-256 deduplication, and pipeline processing.',
    targetPhase: 'Phase 3',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'library',
    label: 'Document Library',
    group: 'Operations',
    description: 'Tenant-isolated document repository with full-text OCR and extracted-field filters.',
    targetPhase: 'Phase 8',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'monitor',
    label: 'Processing Monitor',
    group: 'Operations',
    description: 'Stage-by-stage durable job queue monitor with retries and cancellations.',
    targetPhase: 'Phase 3–4',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'batches',
    label: 'Batch Processing',
    group: 'Operations',
    description: 'High-volume batch job progress, partial-completion reporting, and bulk JSON/CSV exports.',
    targetPhase: 'Phase 8',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'document-detail',
    label: 'Document Detail',
    group: 'Review & Validation',
    description: 'Document metadata, stage execution history, raw OCR text, and retention schedule.',
    targetPhase: 'Phase 4–6',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'extraction-results',
    label: 'Extraction Results',
    group: 'Review & Validation',
    description: 'Schema-validated structured JSON output with typed decimals, dates, and field evidence.',
    targetPhase: 'Phase 5–6',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'side-by-side',
    label: 'Document Viewer',
    group: 'Review & Validation',
    description: 'Synchronized side-by-side original page canvas and extracted-data inspector.',
    targetPhase: 'Phase 7',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'human-review',
    label: 'Human Review',
    group: 'Review & Validation',
    description: 'Keyboard-driven HITL queue with bounding-box jumps, diff history, and approval sign-off.',
    targetPhase: 'Phase 7',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'validation-results',
    label: 'Validation Results',
    group: 'Review & Validation',
    description: 'Deterministic arithmetic, date chronology, currency, and duplicate rule evaluation.',
    targetPhase: 'Phase 6',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'schemas',
    label: 'Schema Management',
    group: 'Schemas & Automation',
    description: 'Immutable SemVer JSON Schema registry for invoices, receipts, POs, and extensible types.',
    targetPhase: 'Phase 5',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'document-types',
    label: 'Document Types',
    group: 'Schemas & Automation',
    description: 'Classification categories, confidence thresholds, and mandatory review amount rules.',
    targetPhase: 'Phase 5',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'api-integrations',
    label: 'API & Webhooks',
    group: 'Schemas & Automation',
    description: 'Scoped API keys, HMAC-SHA256 webhook endpoints, delivery logs, and deferred ERP adapters.',
    targetPhase: 'Phase 9',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'users-orgs',
    label: 'Users & Organizations',
    group: 'Governance & System',
    description: 'Multi-tenant organization settings, member directory, and 5-role RBAC assignments.',
    targetPhase: 'Phase 2',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'usage-analytics',
    label: 'Usage & Analytics',
    group: 'Governance & System',
    description: 'Measured page quotas, STP rates, reviewer correction rates, latency, and token cost.',
    targetPhase: 'Phase 9–10',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'audit-history',
    label: 'Audit History',
    group: 'Governance & System',
    description: 'Immutable append-only log of uploads, schema publishes, field edits, and approvals.',
    targetPhase: 'Phase 2',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
  {
    id: 'settings',
    label: 'System Settings',
    group: 'Governance & System',
    description: 'Retention policies, PII masking defaults, confidence gates, and security controls.',
    targetPhase: 'Phase 2 & 8',
    shellStatus: 'Implemented',
    pipelineStatus: 'Implemented',
  },
];

export const WORKSPACE_GROUPS: WorkspaceGroup[] = [
  'Operations',
  'Review & Validation',
  'Schemas & Automation',
  'Governance & System',
];
