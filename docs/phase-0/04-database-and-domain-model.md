# Deliverable 14: Database & Domain Model

---

## 1. Domain Model Overview

EDIP organizes all domain objects under an immutable `Organization (Tenant)` boundary. Every operational table carries `tenant_id UUID NOT NULL` indexed as the leading column and protected by PostgreSQL Row-Level Security (RLS).

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ MEMBERSHIPS : has
    USERS ||--o{ MEMBERSHIPS : belongs_to
    ORGANIZATIONS ||--o{ API_KEYS : issues
    ORGANIZATIONS ||--o{ DOCUMENT_TYPES : configures
    DOCUMENT_TYPES ||--o{ EXTRACTION_SCHEMAS : versions
    ORGANIZATIONS ||--o{ BATCHES : submits
    BATCHES ||--o{ DOCUMENTS : groups
    ORGANIZATIONS ||--o{ DOCUMENTS : owns
    DOCUMENTS ||--o{ DOCUMENT_PAGES : contains
    DOCUMENTS ||--o{ PROCESSING_JOBS : executes
    PROCESSING_JOBS ||--o{ JOB_STAGE_RUNS : tracks
    DOCUMENTS ||--o{ EXTRACTION_RUNS : produces
    EXTRACTION_RUNS ||--o{ EXTRACTED_FIELDS : stores
    EXTRACTION_RUNS ||--o{ VALIDATION_RESULTS : evaluates
    EXTRACTED_FIELDS ||--o{ FIELD_CORRECTIONS : records
    DOCUMENTS ||--o{ REVIEW_TASKS : requires
    ORGANIZATIONS ||--o{ WEBHOOK_ENDPOINTS : configures
    WEBHOOK_ENDPOINTS ||--o{ WEBHOOK_DELIVERIES : dispatches
    ORGANIZATIONS ||--o{ AUDIT_LOGS : records
```

---

## 2. Core Entities & Schema Specification (PostgreSQL 16)

### 2.1 Multi-Tenancy & Access Control
- **`organizations`**: `id (uuid PK)`, `name`, `slug (unique)`, `plan_tier`, `monthly_page_quota`, `retention_days_default`, `settings_jsonb` (auto-approve threshold, PII masking toggle), `created_at`.
- **`users`**: `id (uuid PK)`, `email (unique)`, `password_hash`, `full_name`, `is_active`, `created_at`, `last_login_at`.
- **`memberships`**: `id (uuid PK)`, `tenant_id (FK)`, `user_id (FK)`, `role` (`OWNER | ADMIN | REVIEWER | ANALYST | VIEWER`), `created_at`. Unique `(tenant_id, user_id)`.
- **`api_keys`**: `id (uuid PK)`, `tenant_id (FK)`, `name`, `key_prefix`, `key_hash (SHA-256)`, `scopes (text[])`, `expires_at`, `revoked_at`, `created_by (FK)`. *(Raw key shown once at creation; never stored).*

### 2.2 Document Types & Versioned Schemas
- **`document_types`**: `id (uuid PK)`, `tenant_id (FK, nullable for system templates)`, `key` (`invoice`, `receipt`, `purchase_order`, `contract`, etc.), `display_name`, `classification_hints`, `auto_approve_min_confidence (numeric)`, `mandatory_review_amount_threshold (numeric)`, `is_active`.
- **`extraction_schemas`**: `id (uuid PK)`, `tenant_id (FK)`, `document_type_id (FK)`, `version` (SemVer e.g. `1.0.0`), `json_schema (jsonb)`, `validation_rules_jsonb (jsonb)`, `is_published (boolean)`, `is_immutable (boolean)`, `created_by`, `published_at`.

### 2.3 Documents, Pages & Processing Jobs
- **`batches`**: `id (uuid PK)`, `tenant_id (FK)`, `name`, `source` (`WEB | API`), `status` (`QUEUED | PROCESSING | COMPLETED | PARTIAL | FAILED | CANCELLED`), `total_count`, `completed_count`, `failed_count`, `created_by`, `created_at`.
- **`documents`**: `id (uuid PK)`, `tenant_id (FK)`, `batch_id (FK, nullable)`, `original_filename`, `mime_type`, `byte_size`, `sha256_hash`, `storage_key`, `page_count`, `detected_language`, `classification_type`, `classification_subtype`, `classification_confidence`, `ingestion_status`, `review_status` (`PENDING | AUTO_APPROVED | NEEDS_REVIEW | MANDATORY_REVIEW | APPROVED | REJECTED`), `is_duplicate (boolean)`, `duplicate_of_doc_id (uuid, nullable)`, `retention_expires_at`, `deleted_at`, `created_at`.
  - Indexes: `(tenant_id, sha256_hash)`, `(tenant_id, review_status, created_at DESC)`, `(tenant_id, classification_type)`.
- **`document_pages`**: `id (uuid PK)`, `tenant_id (FK)`, `document_id (FK)`, `page_number (int)`, `is_digital_text (boolean)`, `rotation_applied_deg (int)`, `width_px`, `height_px`, `page_image_storage_key`, `ocr_text (text)`, `ocr_tsv (tsvector GENERATED ALWAYS)`, `layout_ir_storage_key`, `ocr_mean_confidence (numeric)`.
  - Index: `GIN(ocr_tsv)` for tenant-scoped full-text search.
- **`processing_jobs`**: `id (uuid PK)`, `tenant_id (FK)`, `document_id (FK)`, `idempotency_key`, `status` (`QUEUED | RUNNING | RETRYING | COMPLETED | PARTIAL | FAILED | CANCELLED`), `current_stage`, `attempt_count`, `error_code`, `error_message`, `started_at`, `completed_at`, `total_duration_ms`.
- **`job_stage_runs`**: `id (uuid PK)`, `tenant_id (FK)`, `job_id (FK)`, `stage_name`, `attempt_number`, `status`, `input_hash`, `output_ref`, `provider_name`, `model_name`, `tokens_in`, `tokens_out`, `estimated_cost_usd`, `duration_ms`, `error_detail`, `created_at`.

### 2.4 Extraction, Evidence, Validation & Review
- **`extraction_runs`**: `id (uuid PK)`, `tenant_id (FK)`, `document_id (FK)`, `job_id (FK)`, `schema_id (FK)`, `schema_version`, `structured_payload (jsonb)`, `overall_confidence (numeric)`, `validation_summary_status` (`PASSED | PASSED_WITH_WARNINGS | FAILED`), `is_current (boolean)`, `created_at`.
  - Index: `GIN(structured_payload jsonb_path_ops)` for fast extracted-field search.
- **`extracted_fields`**: `id (uuid PK)`, `tenant_id (FK)`, `extraction_run_id (FK)`, `field_path` (e.g. `vendor.name`, `line_items[0].total`), `raw_value`, `normalized_value (jsonb)`, `calibrated_confidence (numeric)`, `raw_signals_jsonb`, `source_page (int)`, `supporting_text`, `bbox_norm (numeric[4])`, `extraction_method`, `validation_status` (`VALID | WARNING | ERROR`), `review_state` (`UNREVIEWED | CONFIRMED | CORRECTED | FLAGGED`).
- **`validation_results`**: `id (uuid PK)`, `tenant_id (FK)`, `extraction_run_id (FK)`, `rule_id`, `rule_name`, `severity` (`INFO | WARNING | ERROR`), `passed (boolean)`, `affected_fields (text[])`, `message`, `details_jsonb`.
- **`review_tasks`**: `id (uuid PK)`, `tenant_id (FK)`, `document_id (FK)`, `extraction_run_id (FK)`, `assigned_to (FK, nullable)`, `priority` (`NORMAL | HIGH`), `trigger_reasons (text[])`, `decision` (`PENDING | APPROVED | REJECTED`), `decision_comment`, `reviewed_by (FK)`, `reviewed_at`.
- **`field_corrections`**: `id (uuid PK)`, `tenant_id (FK)`, `document_id (FK)`, `extraction_run_id (FK)`, `field_path`, `original_value (jsonb)`, `corrected_value (jsonb)`, `reason_code`, `comment`, `corrected_by (FK)`, `corrected_at`. *(Immutable correction history for calibration & active learning).*

### 2.5 Audit, Webhooks & Usage Metering
- **`audit_logs`**: `id (bigserial PK)`, `tenant_id (FK)`, `actor_type` (`USER | API_KEY | SYSTEM`), `actor_id`, `action` (e.g., `DOCUMENT_APPROVED`, `FIELD_CORRECTED`, `SCHEMA_PUBLISHED`), `resource_type`, `resource_id`, `diff_jsonb`, `ip_address`, `user_agent`, `created_at`. *(Append-only; DB role has `INSERT` + `SELECT` only, no `UPDATE`/`DELETE`).*
- **`webhook_endpoints`**: `id (uuid PK)`, `tenant_id (FK)`, `url`, `signing_secret_encrypted`, `subscribed_events (text[])`, `is_active`.
- **`webhook_deliveries`**: `id (uuid PK)`, `tenant_id (FK)`, `endpoint_id (FK)`, `event_type`, `payload_jsonb`, `attempt_count`, `http_status`, `status` (`PENDING | DELIVERED | FAILED | DLQ`), `next_retry_at`.
- **`usage_ledger`**: `id (uuid PK)`, `tenant_id (FK)`, `period_month` (`YYYY-MM`), `pages_ingested`, `ocr_pages`, `llm_tokens_in`, `llm_tokens_out`, `estimated_ai_cost_usd`.

---

## 3. PostgreSQL Row-Level Security (RLS) Policy Pattern

Every tenant-scoped query runs inside a transaction that sets `SET LOCAL app.current_tenant_id = '<uuid>';` immediately after server-side auth verification:

```sql
ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE documents FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_documents ON documents
  USING (tenant_id = current_setting('app.current_tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.current_tenant_id', true)::uuid);
```

This guarantees that even if an application endpoint forgets a `WHERE tenant_id = ?` clause, PostgreSQL rejects or filters cross-tenant access at the engine level.
