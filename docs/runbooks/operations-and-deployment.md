# EDIP Operations & Deployment Runbook

**Platform:** Enterprise Document Intelligence Platform (EDIP)  
**Target Runtime:** Node.js 22+, PostgreSQL 15+ (with `FORCE ROW LEVEL SECURITY`), Isolated Python OCR Sidecar (`/workers/ocr-python/app.py`)

---

## 1. Environment Configuration

Required / supported environment variables (see `.env.example`):

| Variable | Required in Prod | Purpose |
| :--- | :--- | :--- |
| `PORT` | Optional (`3000`) | HTTP listening port for Express + Vite/dist static server |
| `DATABASE_URL` | **Yes** | PostgreSQL connection string (`postgres://user:pass@host:5432/edip`). When omitted in dev/sandbox, PGlite embedded Postgres is used automatically |
| `SESSION_SECRET` | **Yes** | Minimum 32-byte random secret for HMAC-SHA256 bearer session tokens (`openssl rand -hex 32`) |
| `STORAGE_ROOT` | Optional | Local storage path fallback (`.edip-storage`) when S3/object storage provider is not configured |
| `OCR_SIDECAR_URL` | Optional | HTTP URL for isolated Python FastAPI Docling + PaddleOCR worker (`/workers/ocr-python/app.py`) |
| `OCR_SIDECAR_TOKEN` | Recommended if sidecar set | Shared bearer token authenticating requests to the Python OCR sidecar |
| `GEMINI_API_KEY` | Optional | Server-side Gemini API key (`gemini-4-hydrogen` via `@google/genai`). Never expose to browser |
| `CORS_ORIGIN` | Recommended | Comma-separated allowed browser origins |

---

## 2. Database Migrations & Tenant Isolation Verification

1. Migrations in `/server/db/migrations/` run sequentially on startup via `runAllMigrations(ctx)` (`0001_initial_foundation.sql`, `0002_full_platform_tables.sql`).
2. Confirm PostgreSQL non-superuser role `edip_app` exists and holds DML grants (`SELECT, INSERT, UPDATE, DELETE`) on all tenant tables.
3. Verify RLS health after deploy:
   - `GET /api/v1/health` must return `200` with `"database": { "connected": true, "rlsSupported": true, "migrationApplied": true }`.
   - Any response `503` indicates DB connectivity, migration, storage, or queue probe failure.

---

## 3. Isolated Python OCR Sidecar Deployment (Scanned PDFs & Images)

Digital PDFs are parsed directly inside Node.js (`pdfjs-dist`). For scanned PDFs and raster images (`PNG/JPEG/TIFF/WEBP`), deploy `/workers/ocr-python/app.py` inside a separate network-isolated container:
- No outbound internet access or database credentials inside the OCR worker container.
- Enforce per-file memory limits (`--memory=2g`), CPU quota, and non-root execution.
- Point `OCR_SIDECAR_URL` on the control-plane to the internal service endpoint.

---

## 4. Backup, Retention Purge & Recovery

- **PostgreSQL Backups:** Schedule daily automated base backups + WAL archiving (`pgBackRest` or managed cloud snapshots) on the primary database.
- **Object Storage Lifecycle:** Keep versioning enabled on document buckets; lifecycle rules mirror `organizations.retention_days_default`.
- **Retention Purge:** Triggered by organization admins via `POST /api/v1/retention/purge` (or scheduled cron calling the purge job), removing both expired storage blobs and database rows atomically per document.

---

## 5. Incident Triage & Rollback

1. **AI Provider Degraded (`503` / `429`):** When `extractionMode='auto'` is active on digital PDFs, the orchestrator automatically falls back to `DeterministicLayoutExtractionAdapter` with warning logs so ingestion continues uninterrupted. Explicit `extractionMode='gemini'` fails closed with HTTP `503 AI_PROVIDER_UNAVAILABLE`.
2. **Webhook DLQ Replay:** Inspect failed deliveries in the **Webhooks** workspace (`status = 'FAILED' | 'DLQ'`) and trigger replay via `POST /api/v1/webhooks/deliveries/:deliveryId/replay`.
3. **Rollback Procedure:** Roll back container image tag to prior release; database migrations are strictly additive (`IF NOT EXISTS`) to preserve forward/backward schema compatibility during rolling restarts.
