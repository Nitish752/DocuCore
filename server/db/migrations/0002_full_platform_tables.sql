-- Phase 2-9 Complete Multi-Tenant Platform Schema Migration
-- All tenant-scoped tables enforce FORCE ROW LEVEL SECURITY for non-superuser edip_app.

ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS batch_id UUID,
  ADD COLUMN IF NOT EXISTS detected_language TEXT NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS classification_subtype TEXT,
  ADD COLUMN IF NOT EXISTS classification_confidence NUMERIC(5, 4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ingestion_status TEXT NOT NULL DEFAULT 'REGISTERED',
  ADD COLUMN IF NOT EXISTS duplicate_of_doc_id UUID,
  ADD COLUMN IF NOT EXISTS retention_expires_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'WEB',
  status TEXT NOT NULL DEFAULT 'QUEUED',
  total_count INTEGER NOT NULL DEFAULT 0,
  completed_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS batches_tenant_created_idx ON batches (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS document_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  is_digital_text BOOLEAN NOT NULL DEFAULT TRUE,
  rotation_applied_deg INTEGER NOT NULL DEFAULT 0,
  width_px INTEGER NOT NULL DEFAULT 0,
  height_px INTEGER NOT NULL DEFAULT 0,
  page_image_storage_key TEXT,
  ocr_text TEXT NOT NULL DEFAULT '',
  ocr_tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', COALESCE(ocr_text, ''))) STORED,
  layout_ir_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb,
  ocr_mean_confidence NUMERIC(5, 4) NOT NULL DEFAULT 1.0000,
  UNIQUE (tenant_id, document_id, page_number)
);
CREATE INDEX IF NOT EXISTS document_pages_doc_idx ON document_pages (tenant_id, document_id);
CREATE INDEX IF NOT EXISTS document_pages_fts_idx ON document_pages USING GIN (ocr_tsv);

CREATE TABLE IF NOT EXISTS job_stage_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES processing_jobs(id) ON DELETE CASCADE,
  stage_name TEXT NOT NULL,
  attempt_number INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  output_ref TEXT,
  provider_name TEXT,
  model_name TEXT,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  error_detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS job_stage_runs_job_idx ON job_stage_runs (tenant_id, job_id);

CREATE TABLE IF NOT EXISTS extraction_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES processing_jobs(id) ON DELETE CASCADE,
  schema_id UUID NOT NULL REFERENCES extraction_schemas(id) ON DELETE RESTRICT,
  schema_version TEXT NOT NULL,
  structured_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  overall_confidence NUMERIC(5, 4) NOT NULL DEFAULT 0,
  validation_summary_status TEXT NOT NULL DEFAULT 'PENDING',
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS extraction_runs_doc_idx ON extraction_runs (tenant_id, document_id);
CREATE INDEX IF NOT EXISTS extraction_runs_payload_gin_idx ON extraction_runs USING GIN (structured_payload jsonb_path_ops);

CREATE TABLE IF NOT EXISTS extracted_fields (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  extraction_run_id UUID NOT NULL REFERENCES extraction_runs(id) ON DELETE CASCADE,
  field_path TEXT NOT NULL,
  raw_value TEXT,
  normalized_value JSONB,
  value_origin TEXT NOT NULL DEFAULT 'EXTRACTED',
  calibrated_confidence NUMERIC(5, 4) NOT NULL DEFAULT 0,
  raw_signals_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_page INTEGER,
  supporting_text TEXT,
  bbox_norm JSONB,
  extraction_method TEXT NOT NULL,
  validation_status TEXT NOT NULL DEFAULT 'VALID',
  review_state TEXT NOT NULL DEFAULT 'UNREVIEWED'
);
CREATE INDEX IF NOT EXISTS extracted_fields_run_idx ON extracted_fields (tenant_id, extraction_run_id);

CREATE TABLE IF NOT EXISTS validation_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  extraction_run_id UUID NOT NULL REFERENCES extraction_runs(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL,
  rule_name TEXT NOT NULL,
  severity TEXT NOT NULL,
  passed BOOLEAN NOT NULL,
  affected_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  message TEXT NOT NULL,
  details_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS validation_results_run_idx ON validation_results (tenant_id, extraction_run_id);

CREATE TABLE IF NOT EXISTS review_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  extraction_run_id UUID NOT NULL REFERENCES extraction_runs(id) ON DELETE CASCADE,
  assigned_to UUID REFERENCES users(id) ON DELETE SET NULL,
  priority TEXT NOT NULL DEFAULT 'NORMAL',
  trigger_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  decision TEXT NOT NULL DEFAULT 'PENDING',
  decision_comment TEXT,
  override_reason_code TEXT,
  reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS review_tasks_tenant_decision_idx ON review_tasks (tenant_id, decision, created_at DESC);

CREATE TABLE IF NOT EXISTS field_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  extraction_run_id UUID NOT NULL REFERENCES extraction_runs(id) ON DELETE CASCADE,
  field_path TEXT NOT NULL,
  original_value JSONB,
  corrected_value JSONB,
  reason_code TEXT,
  comment TEXT,
  corrected_by UUID REFERENCES users(id) ON DELETE SET NULL,
  corrected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS field_corrections_doc_idx ON field_corrections (tenant_id, document_id, corrected_at DESC);

CREATE TABLE IF NOT EXISTS api_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  scopes JSONB NOT NULL DEFAULT '[]'::jsonb,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS api_keys_tenant_idx ON api_keys (tenant_id);

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  signing_secret TEXT NOT NULL,
  subscribed_events JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS webhook_endpoints_tenant_idx ON webhook_endpoints (tenant_id);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  endpoint_id UUID NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload_jsonb JSONB NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  http_status INTEGER,
  status TEXT NOT NULL DEFAULT 'PENDING',
  last_error TEXT,
  next_retry_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS webhook_deliveries_endpoint_idx ON webhook_deliveries (tenant_id, endpoint_id, created_at DESC);

CREATE TABLE IF NOT EXISTS usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  period_month TEXT NOT NULL,
  documents_ingested INTEGER NOT NULL DEFAULT 0,
  pages_ingested INTEGER NOT NULL DEFAULT 0,
  ocr_pages INTEGER NOT NULL DEFAULT 0,
  llm_tokens_in INTEGER NOT NULL DEFAULT 0,
  llm_tokens_out INTEGER NOT NULL DEFAULT 0,
  estimated_ai_cost_usd NUMERIC(12, 6) NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, period_month)
);

-- Enable and FORCE RLS on all new tenant-scoped tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'batches', 'document_pages', 'job_stage_runs', 'extraction_runs',
    'extracted_fields', 'validation_results', 'review_tasks', 'field_corrections',
    'api_keys', 'webhook_endpoints', 'webhook_deliveries', 'usage_ledger'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON %I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_%I ON %I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
      tbl, tbl
    );
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO edip_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO edip_app;
