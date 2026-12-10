import type { ApiErrorEnvelope, RbacRole } from '../../shared/types.ts';

// Bearer token stored strictly in JS memory (never localStorage or sessionStorage)
let memorySessionToken: string | null = null;

export function setMemorySessionToken(token: string | null): void {
  memorySessionToken = token;
}

export function getMemorySessionToken(): string | null {
  return memorySessionToken;
}

export class ApiClientError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (memorySessionToken) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }
  if (!(init.body instanceof FormData) && init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...init, headers });
  if (res.status === 204) {
    return undefined as T;
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    if (contentType.includes('application/json')) {
      const errBody = (await res.json()) as ApiErrorEnvelope;
      throw new ApiClientError(
        res.status,
        errBody.error?.code || 'API_ERROR',
        errBody.error?.message || `Request failed (${res.status})`,
      );
    }
    throw new ApiClientError(res.status, 'HTTP_ERROR', `Request failed with HTTP ${res.status}`);
  }

  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export interface AuthSessionResponse {
  token: string;
  user: {
    id: string;
    email: string | null;
    fullName: string;
    role: RbacRole;
  };
  organization: {
    id: string;
    name: string;
    slug: string;
    planTier: string;
    monthlyPageQuota: number;
    retentionDaysDefault: number;
    settings: {
      stpEnabled?: boolean;
      maskSensitivePaymentFields?: boolean;
      mandatoryReviewAmountThreshold?: number;
    };
  };
}

export async function registerOrganization(input: {
  organizationName: string;
  fullName: string;
  email: string;
  password: string;
}): Promise<AuthSessionResponse> {
  const data = await apiFetch<AuthSessionResponse>('/api/v1/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  setMemorySessionToken(data.token);
  return data;
}

export async function loginUser(input: {
  email: string;
  password: string;
}): Promise<AuthSessionResponse> {
  const data = await apiFetch<AuthSessionResponse>('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  setMemorySessionToken(data.token);
  return data;
}

export async function uploadSingleDocument(params: {
  file: File;
  docTypeHint?: string;
  extractionMode?: 'auto' | 'deterministic' | 'gemini';
}): Promise<Record<string, unknown>> {
  const form = new FormData();
  form.append('file', params.file);
  if (params.docTypeHint) form.append('docTypeHint', params.docTypeHint);
  if (params.extractionMode) form.append('extractionMode', params.extractionMode);
  return apiFetch('/api/v1/documents', {
    method: 'POST',
    headers: { 'Idempotency-Key': crypto.randomUUID() },
    body: form,
  });
}

export async function uploadBatchDocuments(params: {
  files: File[];
  name: string;
  extractionMode?: 'auto' | 'deterministic' | 'gemini';
}): Promise<Record<string, unknown>> {
  const form = new FormData();
  form.append('name', params.name);
  if (params.extractionMode) form.append('extractionMode', params.extractionMode);
  for (const f of params.files) {
    form.append('files', f);
  }
  return apiFetch('/api/v1/batches', {
    method: 'POST',
    body: form,
  });
}

export interface DocumentListItem {
  id: string;
  batch_id: string | null;
  original_filename: string;
  mime_type: string;
  byte_size: number;
  page_count: number;
  detected_language: string;
  classification_type: string;
  classification_confidence: string;
  ingestion_status: string;
  review_status: string;
  is_duplicate: boolean;
  created_at: string;
  overall_confidence: string | null;
  validation_summary_status: string | null;
  structured_payload: Record<string, unknown> | null;
}

export async function listDocuments(params?: {
  q?: string;
  docType?: string;
  reviewStatus?: string;
}): Promise<{ documents: DocumentListItem[] }> {
  const sp = new URLSearchParams();
  if (params?.q) sp.set('q', params.q);
  if (params?.docType) sp.set('docType', params.docType);
  if (params?.reviewStatus) sp.set('reviewStatus', params.reviewStatus);
  const qs = sp.toString();
  return apiFetch(`/api/v1/documents${qs ? `?${qs}` : ''}`);
}

export async function getDocumentDetail(id: string): Promise<{
  document: DocumentListItem & { sha256_hash: string };
  pages: Array<{
    id: string;
    page_number: number;
    is_digital_text: boolean;
    width_px: number;
    height_px: number;
    ocr_text: string;
    ocr_mean_confidence: string;
    layout_ir_jsonb: {
      lines?: Array<{ text: string; bbox: [number, number, number, number] }>;
    };
  }>;
  jobs: Array<{ id: string; status: string; current_stage: string; attempt_count: number; error_message: string | null; created_at: string }>;
  stages: Array<{ id: string; stage_name: string; status: string; provider_name: string | null; model_name: string | null; tokens_in: number; tokens_out: number; estimated_cost_usd: string; duration_ms: number }>;
}> {
  return apiFetch(`/api/v1/documents/${encodeURIComponent(id)}`);
}

export async function getDocumentExtraction(id: string): Promise<{
  run: {
    id: string;
    schema_version: string;
    structured_payload: Record<string, unknown>;
    overall_confidence: string;
    validation_summary_status: string;
    created_at: string;
  };
  fields: Array<{
    id: string;
    field_path: string;
    raw_value: string | null;
    normalized_value: unknown;
    value_origin: string;
    calibrated_confidence: string;
    source_page: number | null;
    supporting_text: string | null;
    bbox_norm: [number, number, number, number] | null;
    extraction_method: string;
    validation_status: string;
    review_state: string;
  }>;
  validations: Array<{
    id: string;
    rule_id: string;
    rule_name: string;
    severity: string;
    passed: boolean;
    affected_fields: string[];
    message: string;
  }>;
  corrections: Array<{
    id: string;
    field_path: string;
    original_value: unknown;
    corrected_value: unknown;
    reason_code: string | null;
    comment: string | null;
    corrected_at: string;
  }>;
}> {
  return apiFetch(`/api/v1/documents/${encodeURIComponent(id)}/extraction`);
}

export async function fetchDocumentBlobUrl(id: string): Promise<string> {
  const headers = new Headers();
  if (memorySessionToken) headers.set('Authorization', `Bearer ${memorySessionToken}`);
  const res = await fetch(`/api/v1/documents/${encodeURIComponent(id)}/file`, { headers });
  if (!res.ok) throw new Error('Unable to load document file');
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function downloadDocumentExport(
  id: string,
  format: 'json' | 'csv',
  includeUnapproved = false,
): Promise<{ content: string; filename: string }> {
  const headers = new Headers();
  if (memorySessionToken) headers.set('Authorization', `Bearer ${memorySessionToken}`);
  const res = await fetch(
    `/api/v1/documents/${encodeURIComponent(id)}/export?format=${format}&includeUnapproved=${includeUnapproved}`,
    { headers },
  );
  if (!res.ok) {
    const err = (await res.json()) as ApiErrorEnvelope;
    throw new ApiClientError(res.status, err.error.code, err.error.message);
  }
  const content = await res.text();
  return { content, filename: `document-${id}.${format}` };
}

export async function patchDocumentFields(
  id: string,
  updates: Record<string, unknown>,
  comment?: string,
): Promise<Record<string, unknown>> {
  return apiFetch(`/api/v1/documents/${encodeURIComponent(id)}/fields`, {
    method: 'PATCH',
    body: JSON.stringify({ updates, comment }),
  });
}

export async function submitReviewDecision(
  id: string,
  body: { decision: 'APPROVED' | 'REJECTED'; comment?: string; overrideReasonCode?: string },
): Promise<Record<string, unknown>> {
  return apiFetch(`/api/v1/documents/${encodeURIComponent(id)}/review/decision`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function listReviewQueue() {
  return apiFetch<{
    tasks: Array<{
      id: string;
      document_id: string;
      original_filename: string;
      classification_type: string;
      review_status: string;
      priority: string;
      trigger_reasons: string[];
      decision: string;
      overall_confidence: string;
      validation_summary_status: string;
      created_at: string;
    }>;
  }>('/api/v1/reviews/queue');
}

export async function listJobs() {
  return apiFetch<{
    jobs: Array<{
      id: string;
      document_id: string;
      original_filename: string;
      classification_type: string;
      status: string;
      current_stage: string;
      attempt_count: number;
      error_code: string | null;
      error_message: string | null;
      created_at: string;
    }>;
  }>('/api/v1/jobs');
}

export async function retryJob(jobId: string) {
  return apiFetch(`/api/v1/jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST' });
}

export async function cancelJob(jobId: string) {
  return apiFetch(`/api/v1/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
}

export async function listBatches() {
  return apiFetch<{
    batches: Array<{
      id: string;
      name: string;
      source: string;
      status: string;
      total_count: number;
      completed_count: number;
      failed_count: number;
      created_at: string;
    }>;
  }>('/api/v1/batches');
}

export async function downloadBatchExport(batchId: string, format: 'json' | 'csv') {
  const headers = new Headers();
  if (memorySessionToken) headers.set('Authorization', `Bearer ${memorySessionToken}`);
  const res = await fetch(`/api/v1/batches/${encodeURIComponent(batchId)}/export?format=${format}`, {
    headers,
  });
  if (!res.ok) throw new Error('Batch export failed');
  return { content: await res.text(), filename: `batch-${batchId}.${format}` };
}

export async function listSchemas() {
  return apiFetch<{
    schemas: Array<{
      id: string;
      document_type_id: string;
      document_type_key: string;
      document_type_name: string;
      version: string;
      json_schema: Record<string, unknown>;
      is_published: boolean;
      is_immutable: boolean;
      published_at: string | null;
    }>;
  }>('/api/v1/schemas');
}

export async function createSchemaVersion(body: {
  documentTypeId: string;
  version: string;
  jsonSchema: Record<string, unknown>;
}) {
  return apiFetch('/api/v1/schemas', { method: 'POST', body: JSON.stringify(body) });
}

export async function publishSchemaVersion(id: string) {
  return apiFetch(`/api/v1/schemas/${encodeURIComponent(id)}/publish`, { method: 'POST' });
}

export async function listDocumentTypes() {
  return apiFetch<{
    documentTypes: Array<{
      id: string;
      key: string;
      display_name: string;
      auto_approve_min_confidence: string;
      mandatory_review_amount_threshold: string;
      is_active: boolean;
    }>;
  }>('/api/v1/document-types');
}

export async function updateDocumentType(
  id: string,
  body: { autoApproveMinConfidence?: number; mandatoryReviewAmountThreshold?: number; isActive?: boolean },
) {
  return apiFetch(`/api/v1/document-types/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}

export async function listMembers() {
  return apiFetch<{
    members: Array<{
      id: string;
      user_id: string;
      email: string;
      full_name: string;
      role: RbacRole;
      is_active: boolean;
      created_at: string;
    }>;
  }>('/api/v1/organizations/members');
}

export async function addOrgMember(body: {
  email: string;
  fullName: string;
  password: string;
  role: RbacRole;
}) {
  return apiFetch('/api/v1/organizations/members', { method: 'POST', body: JSON.stringify(body) });
}

export async function updateMemberRole(memberId: string, role: RbacRole) {
  return apiFetch(`/api/v1/organizations/members/${encodeURIComponent(memberId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ role }),
  });
}

export async function updateOrgSettings(body: {
  retentionDaysDefault?: number;
  stpEnabled?: boolean;
  maskSensitivePaymentFields?: boolean;
}) {
  return apiFetch('/api/v1/organizations/settings', { method: 'PATCH', body: JSON.stringify(body) });
}

export async function listApiKeys() {
  return apiFetch<{
    apiKeys: Array<{
      id: string;
      name: string;
      key_prefix: string;
      scopes: string[];
      revoked_at: string | null;
      created_at: string;
    }>;
  }>('/api/v1/api-keys');
}

export async function createApiKey(name: string, scopes: string[]) {
  return apiFetch<{ apiKey: Record<string, unknown>; rawKey: string }>('/api/v1/api-keys', {
    method: 'POST',
    body: JSON.stringify({ name, scopes }),
  });
}

export async function revokeApiKey(id: string) {
  return apiFetch(`/api/v1/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function listWebhooks() {
  return apiFetch<{
    endpoints: Array<{ id: string; url: string; subscribed_events: string[]; is_active: boolean; created_at: string }>;
    deliveries: Array<{ id: string; endpoint_id: string; event_type: string; attempt_count: number; http_status: number | null; status: string; last_error: string | null; created_at: string }>;
  }>('/api/v1/webhooks');
}

export async function createWebhookEndpoint(url: string, subscribedEvents: string[]) {
  return apiFetch<{ endpoint: Record<string, unknown>; signingSecret: string }>('/api/v1/webhooks', {
    method: 'POST',
    body: JSON.stringify({ url, subscribedEvents }),
  });
}

export async function replayWebhookDelivery(deliveryId: string) {
  return apiFetch(`/api/v1/webhooks/deliveries/${encodeURIComponent(deliveryId)}/replay`, {
    method: 'POST',
  });
}

export async function getUsageAnalytics() {
  return apiFetch<{
    ledger: Array<{
      period_month: string;
      documents_ingested: number;
      pages_ingested: number;
      ocr_pages: number;
      llm_tokens_in: number;
      llm_tokens_out: number;
      estimated_ai_cost_usd: string;
    }>;
    statusCounts: Array<{ review_status: string; count: string }>;
    correctionCount: number;
    avgStageDurationMs: number;
  }>('/api/v1/usage');
}

export async function listAuditLogs() {
  return apiFetch<{
    logs: Array<{
      id: number;
      actor_type: string;
      actor_id: string;
      action: string;
      resource_type: string;
      resource_id: string;
      diff_jsonb: Record<string, unknown>;
      created_at: string;
    }>;
  }>('/api/v1/audit-logs');
}

export async function runRetentionPurge() {
  return apiFetch<{ purgedCount: number }>('/api/v1/retention/purge', { method: 'POST' });
}
