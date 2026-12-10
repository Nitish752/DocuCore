# Deliverable 21: API & Integration Specification

---

## 1. API Design Principles
- **Base Path & Versioning:** All public endpoints live under `/api/v1/...`. Breaking schema or contract changes increment major version (`/api/v2`).
- **Authentication:** Dual support:
  1. **User Sessions:** HTTP-only Secure `SameSite=Lax` cookies / short-lived JWTs for web workspace.
  2. **Service API Keys:** `Authorization: Bearer edip_live_<token>` scoped per tenant and permission (`documents:write`, `documents:read`, `review:write`, `schemas:read`, `schemas:write`, `exports:read`).
- **Tenant Context:** Derived exclusively from authenticated session/API key—never accepted from client query params or request body headers to override tenancy.
- **Idempotency:** Write endpoints (`POST /documents`, `POST /batches`) honor `Idempotency-Key` header (24h window).
- **Standard Error Envelope:**
```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Subtotal plus tax does not match total amount.",
    "request_id": "req_01J...",
    "details": [{ "field": "total_amount", "rule_id": "VAL-INV-002" }]
  }
}
```

---

## 2. REST API v1 Endpoint Inventory

### 2.1 Document Submission & Processing Status
- **`POST /api/v1/documents`** (`multipart/form-data` or pre-signed upload URL flow)
  - Inputs: `file`, optional `document_type_hint`, `schema_version`, `external_reference_id`, `metadata` (JSON).
  - Response `202 Accepted`: `{ "document_id", "job_id", "status": "QUEUED", "sha256", "is_duplicate_file": false }`.
- **`POST /api/v1/batches`**
  - Accepts up to 100 files or manifest of pre-signed object keys; returns `batch_id` + per-document job IDs.
- **`GET /api/v1/documents`**
  - Query params: `q` (FTS + JSONB search), `doc_type`, `review_status`, `validation_status`, `batch_id`, `created_from`, `created_to`, `cursor`, `limit (max 100)`.
- **`GET /api/v1/documents/:id`**
  - Returns document metadata, page count, classification, current job status, and signed short-lived URLs (60s TTL) for page renders.
- **`GET /api/v1/jobs/:job_id`** & **`POST /api/v1/jobs/:job_id/retry`** & **`POST /api/v1/jobs/:job_id/cancel`**
  - Stage-by-stage status, timings, error codes, and safe idempotent retry/cancellation.

### 2.2 Extracted Data & Exports
- **`GET /api/v1/documents/:id/extraction`**
  - Returns strict `structured_payload`, `schema_version`, `overall_confidence`, `validation_results[]`, and field-level `evidence[]` (page, bbox, supporting text, calibrated confidence, review state).
- **`GET /api/v1/documents/:id/export?format=json|csv`**
  - Enforces export permission; blocks unapproved `FAILED` extractions unless `?include_unapproved=true` is explicitly requested by authorized `ADMIN`/`REVIEWER`.
- **`POST /api/v1/batches/:id/export`**
  - Generates asynchronous ZIP/CSV/NDJSON archive for completed batch documents.

### 2.3 Human Review Operations
- **`GET /api/v1/reviews/queue`**
  - Lists `MANDATORY_REVIEW` and `NEEDS_REVIEW` tasks ordered by priority & age.
- **`PATCH /api/v1/documents/:id/fields`**
  - Updates one or more extracted fields; writes immutable `field_corrections`, re-runs Deterministic Validation Engine synchronously, and returns updated `validation_results`.
- **`POST /api/v1/documents/:id/review/decision`**
  - Body: `{ "decision": "APPROVED | REJECTED", "comment": "...", "override_reason_code": "..." }`. Enforces RBAC (`REVIEWER`, `ADMIN`, `OWNER`).

### 2.4 Schema & Document-Type Management
- **`GET /api/v1/document-types`** / **`POST /api/v1/document-types`**
- **`GET /api/v1/schemas`** / **`POST /api/v1/schemas`** (draft) / **`POST /api/v1/schemas/:id/publish`** (locks immutable SemVer).

### 2.5 Webhooks & Audit
- **`POST /api/v1/webhooks`** / **`GET /api/v1/webhooks/:id/deliveries`** / **`POST /api/v1/webhooks/deliveries/:delivery_id/replay`**
- **`GET /api/v1/audit-logs`** (filterable by `actor_id`, `action`, `resource_id`, date range).

---

## 3. Webhook Security & Delivery Contract
- **Events:** `document.processed`, `document.needs_review`, `document.approved`, `document.rejected`, `document.failed`, `batch.completed`.
- **HMAC-SHA256 Verification:** Every request includes `X-EDIP-Timestamp` (Unix seconds) and `X-EDIP-Signature: v1=<hmac_sha256(secret, timestamp + "." + raw_body)>` to prevent spoofing and replay attacks.
- **Retry & SSRF Protection:** Outbound webhook URLs must resolve to public non-RFC1918/non-link-local IPs (blocking `169.254.169.254`, `127.0.0.1`, `10.0.0.0/8`). Failed deliveries retry 6 times (`10s, 30s, 2m, 10m, 1h, 4h`) before moving to DLQ.

---

## 4. ERP, Accounting & Storage Integration Interfaces (`Planned / Not Implemented`)
- MVP ships **Webhook + REST API + CSV/JSON Export**.
- Internal `IntegrationConnector` TypeScript interfaces (`ErpPushConnector`, `CloudStoragePullConnector`) are defined in Phase 9 for future NetSuite, SAP, Xero, QuickBooks, S3, and Google Drive adapters. **No live third-party ERP integration is claimed in MVP.**
