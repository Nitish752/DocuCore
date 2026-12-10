# Changelog — Enterprise Document Intelligence Platform (EDIP)

## [1.0.0-rc1] — Phases 0–11 Release Candidate

### Added
- **Multi-Tenant Foundation & Tenant Isolation:** PostgreSQL schema (`0001_initial_foundation.sql`, `0002_full_platform_tables.sql`) enforcing `FORCE ROW LEVEL SECURITY` under non-superuser `edip_app` across all 18 tenant-scoped tables, tested with negative cross-tenant IDOR verification.
- **Authentication, RBAC & Org Management:** `scrypt` password hashing, HMAC-SHA256 memory-only bearer tokens, scoped API keys (`edip_live_...`), 5 RBAC roles (`OWNER`, `ADMIN`, `REVIEWER`, `ANALYST`, `VIEWER`), server-side sensitive field masking, and immutable audit logs.
- **Security-Hardened Ingestion & Durable Jobs:** Magic-byte validation (`PDF/PNG/JPEG/TIFF/WEBP`), 25 MB / 100-page bounds, EICAR & active-PDF (`/Launch`, `/RichMedia`) malware guard, path-confined storage abstraction (`LocalStorageProvider`), and idempotent PostgreSQL job state & stage checkpoints (`PgDurableJobQueue`).
- **OCR, Classification, Extraction & Prompt-Injection Defense:** Digital PDF layout parser (`pdfjs-dist`), Python Docling/PaddleOCR sidecar adapter (`HybridOcrService` + `/workers/ocr-python/app.py`), provider-independent AI adapter (`GeminiExtractionAdapter` + `DeterministicLayoutExtractionAdapter`) with randomized XML untrusted-content sandboxing and graceful fallback on transient upstream errors.
- **Deterministic Validation & Post-Hoc Confidence Calibration:** Fixed-point decimal (`decimal.js`) rules (`VAL-INV-001..009`, `VAL-REC-*`, `VAL-PO-*`, `VAL-CON-*`), duplicate SHA-256 and business-key detection, evidence page + normalized bounding-box (`bbox_norm`) attribution, and 5-signal calibrated confidence with ECE computation.
- **HITL Review, Library, Batches, Exports & Webhooks:** Side-by-side document evidence overlay viewer, inline field correction with prototype-pollution protection and rule re-evaluation, override enforcement, full-text & JSONB search, partial batch processing, JSON/CSV exports, HMAC-SHA256 webhooks with SSRF IP/DNS blocking and DLQ replay, and usage ledger analytics.
- **Evaluation & Release Engineering:** Reproducible `EDIP-Eval-v1` benchmark (`/evals/run-eval.ts`), multi-stage `Dockerfile`, and operations runbook.
