# Deliverables 5–11: PRD, Requirements, Personas, Feature Inventory, MVP Scope & User Stories

---

## 1. Product Requirements Document (PRD) (Deliverable #5)

### 1.1 Product Summary
EDIP is a multi-tenant B2B SaaS platform and developer API that automates document ingestion, OCR/layout parsing, classification, schema-driven structured extraction, deterministic business validation, and human-in-the-loop (HITL) review for business documents—starting with **Financial Documents (Invoices, Receipts, Purchase Orders, Credit/Debit Notes)** and extensible via versioned schemas to **Legal Contracts** and **Business Forms**.

### 1.2 Measurable Product Objectives (MVP Release)
1. **Extraction Quality:** Achieve ≥ 95.0% header field F1 on digital PDFs and ≥ 90.0% on scanned invoices; ≥ 88.0% line-item exact table accuracy across stratified test sets.
2. **Zero Silent Bad Data:** 100% of API/UI accepted records pass strict JSON Schema validation and deterministic arithmetic/date/currency verification (or carry explicit human-override audit stamps).
3. **Review Efficiency:** Cut average human review time per flagged invoice from ~4–8 minutes (manual entry) to ≤ 45 seconds via side-by-side page jumping, evidence highlighting, and keyboard navigation.
4. **Strict Tenant Isolation:** 0 cross-tenant access vulnerabilities verified by automated negative security tests.

---

## 2. Functional Requirements (Deliverable #6)

### 2.1 Multi-Tenancy, Auth & RBAC
- **FR-001:** Support Organizations (Tenants), Users, and Organization Memberships with roles: `OWNER`, `ADMIN`, `REVIEWER`, `ANALYST`, `VIEWER`, and service `API_KEY`.
- **FR-002:** Enforce server-side and database-level (`tenant_id` + RLS) isolation on every API request, storage object read/write, search query, and webhook event.
- **FR-003:** Provide immutable audit logging for document uploads, schema edits, extractions, field corrections, approvals/rejections, exports, and role changes.

### 2.2 Document Ingestion & Job Management
- **FR-010:** Support single-file, drag-and-drop multi-file, and API batch upload for `application/pdf`, `image/png`, `image/jpeg`, `image/tiff`, and `image/webp`.
- **FR-011:** Validate magic-byte file headers (not merely extensions), enforce configurable size limits (default 25 MB/file, 100 pages/PDF, 100 files/batch), and compute SHA-256 content hashes for duplicate detection.
- **FR-012:** Manage asynchronous processing jobs with explicit states (`QUEUED`, `RUNNING`, `RETRYING`, `PARTIAL`, `FAILED`, `CANCELLED`, `COMPLETED`), idempotency keys, and manual retry/cancel controls.

### 2.3 OCR, Layout Understanding & Classification
- **FR-015:** Automatically detect digital-text PDFs vs. image/scanned PDFs on a per-page basis.
- **FR-016:** Extract page-level text, reading order, word/block bounding boxes, and table structures; apply image preprocessing (deskew, orientation detection/auto-rotation, contrast/DPI normalization) on low-quality scans.
- **FR-017:** Classify document type (`invoice`, `receipt`, `purchase_order`, `credit_note`, `contract`, `business_form`, `unknown`), subtype, language (ISO-639-1), and page count with confidence score and manual reclassification override.

### 2.4 Schema Management & Intelligent Extraction
- **FR-020:** Provide versioned Extraction Schemas (`v1.0.0`, immutable once published) defining typed fields, required/optional flags, normalization rules, and validation hooks.
- **FR-021:** Extract structured JSON strictly conforming to the target schema, normalizing dates to ISO-8601 (`YYYY-MM-DD`), currencies to ISO-4217 (`USD`, `EUR`, etc.), and monetary amounts to exact decimal strings/numeric minor-unit-safe decimals.
- **FR-022:** Support configurable custom document types and custom schemas per tenant without code changes.

### 2.5 Confidence, Evidence & Deterministic Validation
- **FR-025:** Store per-field evidence: `value`, `raw_text`, `calibrated_confidence` (0.0–1.0), `source_page`, `bbox` `[x1, y1, x2, y2]` normalized `[0..1]`, `extraction_method`, `validation_status`, and `correction_history`.
- **FR-030:** Run a deterministic Validation Engine independent of the LLM: invoice subtotal + tax - discount == total (within configurable rounding tolerance e.g. ±0.02), line-item math (`qty * unit_price == line_total`), sum of line items == subtotal, date consistency (`due_date >= invoice_date`), required fields, duplicate vendor+invoice_number+amount check, and tenant-configurable JSONLogic rules.
- **FR-031:** Never promote records with `ERROR`-level validation failures or schema violations to `APPROVED` state without explicit authorized human override with reason code.

### 2.6 Human-in-the-Loop (HITL) Review Workspace
- **FR-035:** Route documents via confidence + validation policy into `AUTO_APPROVED` (STP), `NEEDS_REVIEW`, or `MANDATORY_REVIEW`.
- **FR-036:** Provide a synchronized side-by-side Document & Extracted-Data Viewer: clicking any field jumps to the exact source page and highlights the bounding box/supporting text.
- **FR-037:** Allow reviewers to edit fields, add/edit/delete line items, flag ambiguous fields, add comments, compare Original AI vs. Human-Corrected diffs, and Approve or Reject with recorded reviewer identity and timestamp.

### 2.7 Library, Search, Exports & APIs
- **FR-040:** Provide searchable Document Library with metadata filters (doc type, status, validation state, date range, vendor, confidence bucket), full-text OCR search, and extracted-field search.
- **FR-041:** Export approved/validated extractions as strict JSON, flattened/line-item CSV, and webhook payloads (`document.processed`, `document.needs_review`, `document.approved`, `batch.completed`).
- **FR-042:** Expose versioned REST API (`/api/v1`) with scoped API keys, rate limiting, and ERP/accounting integration adapter interfaces.

### 2.8 All 17 Required UI Workspaces
1. Dashboard (meaningful operational & accuracy KPIs with defined formulas)
2. Document Upload (single/multi-file, doc-type hint, duplicate warning)
3. Document Library (filters, full-text & field search, bulk actions)
4. Processing Monitor (real-time job queue, stage progress, retries, failures)
5. Document Detail (overview, stage timeline, raw OCR & metadata)
6. Extraction Results (structured JSON, normalized fields, confidence badges, export)
7. Side-by-Side Document & Extracted-Data Viewer (zoom, rotate, page jump, bbox overlay)
8. Human Review Workspace (HITL queue, diff tracking, keyboard shortcuts, approve/reject/comment)
9. Validation Results (rule-by-rule pass/warn/fail breakdown with math trace)
10. Schema Management (versioned field builder, JSON Schema editor, test preview)
11. Document-Type Management (categories, classification thresholds, review policies)
12. Batch Processing (batch jobs, progress bars, partial-success CSV/JSON export)
13. API & Integration Settings (API keys, webhook endpoints, signing secrets, delivery logs, ERP adapter config)
14. User & Organization Management (members, roles, invitations, quotas)
15. Usage & Analytics (pages processed, STP rate, correction rate, latency, estimated cost)
16. Audit History (immutable, filterable event log across org)
17. System Settings (retention policies, confidence thresholds, security/PII masking toggles)

---

## 3. Non-Functional Requirements (Deliverable #7)

| ID | Category | Requirement | Target |
| :--- | :--- | :--- | :--- |
| **NFR-001** | Performance | API p95 response time (non-upload CRUD/search) | ≤ 250 ms |
| **NFR-002** | Pipeline Latency | Digital PDF (1–5 pages) end-to-end processing | p50 ≤ 6s, p95 ≤ 15s |
| **NFR-003** | Pipeline Latency | Scanned PDF (1–5 pages, OCR + VLM) processing | p50 ≤ 15s, p95 ≤ 35s |
| **NFR-010** | Security / Isolation | Tenant data isolation enforcement | 100% server + DB RLS enforcement; 0 cross-tenant leaks |
| **NFR-011** | Security / Untrusted Input | Document prompt-injection immunity | Document text wrapped as untrusted data; schema + RBAC never overridden |
| **NFR-012** | Encryption | Data in transit & at rest | TLS 1.3 in transit; AES-256 at rest for DB and object storage |
| **NFR-020** | Reliability | Job execution durability & idempotency | At-least-once queue + idempotent stage commits; zero lost uploads |
| **NFR-021** | Availability | Control-plane & ingestion API uptime target | 99.9% monthly target (post-Phase 11 production SLA) |
| **NFR-030** | Cost Efficiency | Blended AI/OCR COGS per 3-page invoice | ≤ $0.025/doc |
| **NFR-040** | Accessibility | UI compliance standard | WCAG 2.1 Level AA (keyboard-navigable HITL review, ARIA labels, contrast ≥ 4.5:1) |
| **NFR-050** | Observability | End-to-end stage tracing | 100% of jobs carry `trace_id`, per-stage duration, token count, and error taxonomy |

---

## 4. User Personas and Workflows (Deliverable #8)

1. **Maya — Accounts Payable (AP) Specialist (Role: `REVIEWER`)**
   - *Goals:* Clear daily invoice exception queue quickly, catch vendor overbilling/duplicates, verify PO numbers.
   - *Workflow:* Opens Review Queue → clicks flagged invoice → inspects highlighted red validation warning (e.g., `Subtotal + Tax != Total`) → clicks field to jump to Page 2 → corrects tax amount → adds comment → presses `Ctrl+Enter` to Approve.
2. **David — Finance Controller / AP Manager (Role: `ADMIN`)**
   - *Goals:* Maximize Straight-Through Processing safely, monitor accuracy/correction trends, enforce approval thresholds and audit readiness.
   - *Workflow:* Reviews Dashboard STP & Correction Rate → tightens confidence threshold for invoices > $10,000 → exports monthly audit trail for external auditors.
3. **Priya — Operations / Document Systems Lead (Role: `ADMIN`)**
   - *Goals:* Configure custom fields (e.g., Cost Center, Project Code), tune classification routing, onboard new document types (POs, Delivery Notes, NDAs).
   - *Workflow:* Clones `invoice@1.0.0` → publishes `invoice@1.1.0` with custom `cost_center` rule → runs batch test on 50 historical PDFs.
4. **Alex — Integration / Platform Engineer (Role: `ADMIN` / `API_KEY`)**
   - *Goals:* Automate document ingestion from email/S3 and push validated JSON to NetSuite/SAP/internal backend via webhooks.
   - *Workflow:* Generates scoped API key → configures signed webhook endpoint → calls `POST /api/v1/documents` → receives `document.approved` webhook → persists verified JSON.
5. **Elena — Tenant Organization Owner / Compliance Officer (Role: `OWNER`)**
   - *Goals:* Manage team access, quotas, PII masking, and document retention/deletion policies.
   - *Workflow:* Sets 7-year retention for Financial Docs, 90-day purge for rejected duplicates, reviews Audit History.

---

## 5. Complete Feature Inventory (Deliverable #9)

| Feature Area | MVP (Phases 1–9 Core) | Post-MVP Expansion (Phases 9b–11+) |
| :--- | :--- | :--- |
| **Document Families** | Invoices, Receipts, Purchase Orders, Credit/Debit Notes, Contracts (v1 read/extract schema), Generic Business Forms | Full Contract clause risk playbooks, Insurance Claims, HR Onboarding Packets, Logistics BOLs |
| **Ingestion** | Web multi-upload, REST API upload, Batch API, MIME/magic-byte validation, SHA-256 duplicate check | Email inbox listener (`ap@tenant...`), S3/GCS/SharePoint/Google Drive auto-sync connectors |
| **OCR & Understanding** | Digital PDF text+coords extraction, Image preprocessing (deskew/rotate/DPI), OCR engine adapter (Docling/PaddleOCR + Gemini multimodal) | Specialized handwriting/cursive OCR ensemble, on-prem GPU worker autoscaling |
| **Extraction & Schemas** | Versioned JSON Schemas, typed & normalized output, custom schema builder, line-item tables | Active learning / few-shot tenant correction feedback into prompt examples |
| **Validation & Confidence** | Deterministic financial/date/duplicate rules, JSONLogic custom rules, multi-signal calibrated confidence | Conformal prediction set-outputs, 3-way PO+GRN+Invoice matching against live ERP data |
| **HITL Review** | Side-by-side viewer, bbox highlight, page jump, inline edit, diff history, approve/reject/flag, comments | Multi-step hierarchical approval routing (e.g., > $50k requires VP sign-off) |
| **Search & Management** | Library filters, PostgreSQL FTS OCR search, JSONB extracted-field search, JSON/CSV export, retention purge | Dedicated OpenSearch/Typesense vector + hybrid semantic search |
| **SaaS & Security** | Multi-tenant RBAC + RLS, API keys, HMAC webhooks, audit logs, usage quotas, PII masking in logs | SSO/SAML 2.0 (Okta/Azure AD), SCIM provisioning, BYOK KMS, SOC 2 Type II audit prep |

---

## 6. MVP Scope and Explicit Exclusions (Deliverable #10)

### 6.1 In-Scope for MVP
- Multi-tenant SaaS with Email/Password + Session Auth, Organizations, 5 RBAC roles, and DB Row-Level Security.
- Full 13-stage asynchronous pipeline for PDFs and images (PNG/JPEG/TIFF/WEBP).
- Production-grade Financial extraction schemas (`invoice@1.0.0`, `receipt@1.0.0`, `purchase_order@1.0.0`) plus extensible schema framework (`contract@1.0.0` baseline).
- Independent Deterministic Validation Engine + Multi-Signal Calibrated Confidence + Evidence Attribution.
- Full 17-workspace enterprise web interface including side-by-side HITL Review Workspace.
- Versioned REST API (`/api/v1`), Batch processing, JSON/CSV export, and HMAC-signed Webhooks.
- Stratified Golden Evaluation Harness proving accuracy, calibration, latency, and cost before release.

### 6.2 Explicitly Excluded from MVP (Do Not Build in MVP)
- **Live proprietary ERP connectors** (SAP S/4HANA, Oracle NetSuite, QuickBooks OAuth sync) — MVP provides **standardized Webhook + JSON/CSV APIs and adapter interfaces**, not live ERP middleware.
- **Enterprise SAML/OIDC SSO & SCIM** — Deferred to Phase 11/Enterprise tier.
- **Native mobile apps (iOS/Android)** — Responsive web UI only.
- **Automated fine-tuning / RLHF training of custom LLM weights** — Uses calibrated post-hoc scoring and schema-guided extraction instead.
- **Live email server (IMAP/SMTP) hosting** — Ingestion via Web UI, Batch UI, and REST API in MVP.

---

## 7. Key User Stories and Acceptance Criteria (Deliverable #11)

- **US-01 (Ingestion & Duplicate Guard):** *As an AP Specialist, I want uploaded duplicate invoices flagged automatically so we never pay the same bill twice.*
  - **AC:** Given an uploaded PDF whose SHA-256 matches an existing tenant document OR whose extracted `(vendor_tax_id/normalized_vendor, invoice_number, total_amount)` matches an approved document in the same tenant, the system tags `duplicate_warning: true`, raises a `WARNING`/`ERROR` validation rule, and routes it to `MANDATORY_REVIEW`.
- **US-02 (Deterministic Math Gate):** *As a Finance Controller, I want invoices with arithmetic mismatches blocked from auto-approval even if the AI claims high confidence.*
  - **AC:** Given an invoice where `|subtotal + tax - discount - total| > 0.02`, regardless of confidence score, `validation_status` MUST be `FAILED`, `review_status` MUST be `MANDATORY_REVIEW`, and `AUTO_APPROVED` is strictly forbidden.
- **US-03 (Evidence Jump):** *As a Reviewer, I want clicking any extracted field to jump straight to the page and highlight the source region so I can verify values in seconds.*
  - **AC:** Clicking `total_amount` scrolls the document canvas to `evidence.source_page` within 200ms and renders a visible highlight box at normalized coordinates `evidence.bbox` (or highlights supporting OCR span if bbox unavailable).
- **US-04 (Tenant Isolation):** *As a Security Admin, I want guarantees that Tenant A can never access Tenant B's documents, extractions, schemas, or audit logs.*
  - **AC:** Any API request using Tenant A's credentials with Tenant B's `document_id` returns HTTP `404` or `403`, and direct SQL queries under Tenant A's RLS context return 0 rows for Tenant B.
