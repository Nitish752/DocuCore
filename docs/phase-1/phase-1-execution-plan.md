# Phase 1 Execution Plan — Foundation, App Shell, Design System & DB Schema

**Authorization Reference:** EDIP Phase 0 Conditional Approval & Phase 1 Authorization  
**Scope Boundary:** Strictly foundation, application shells, design system, 17-workspace navigation, PostgreSQL + Drizzle + `FORCE RLS` schema foundation, `StorageProvider` / `JobQueueProvider` interfaces, logging/error handling, and automated verification. Full OCR, AI extraction, and live ERP integrations are explicitly **out of scope** for Phase 1.

---

## 1. Phase 1 Engineering Decisions (Before Implementation)
1. **Local PostgreSQL Runtime Fidelity (`ADR-011`):** Because paid cloud infrastructure is not provisioned in Phase 1, the database layer supports standard `DATABASE_URL` (`node-postgres` `pg`) AND embeds `@electric-sql/pglite` (WASM PostgreSQL) as the zero-cost local development/CI database engine. This allows real PostgreSQL SQL migrations, `JSONB`, `tsvector`, non-superuser database roles, and `FORCE ROW LEVEL SECURITY` policies to be executed and tested locally with 100% SQL parity.
2. **Design System Architecture (`ADR-012`):** Enterprise SaaS light-first neutral workspace (`#F8FAFC` canvas, `#FFFFFF` structural surface, `#0F172A` primary ink, `#1D4ED8` accent, `Plus Jakarta Sans` + `IBM Plex Mono` tabular numerals). Zero pill enclosures on static metadata, zero decorative status dots, zero nested bordered card sandwiches, zero fake metrics.
3. **Storage & Queue Abstractions:** Clean TypeScript interfaces (`StorageProvider`, `JobQueueProvider`) in `server/providers/` decoupled from implementations so Phase 3 can swap in S3/GCS and live `pg-boss` without refactoring control-plane callers.

---

## 2. Phase 1 Acceptance Criteria
- `AC-1.1`: `tsc --noEmit` (`npm run lint`) and `vite build` (`npm run build`) pass with 0 errors.
- `AC-1.2`: Express server serves `/api/v1/health` (verifying live DB connectivity) and mounts Vite middlewares cleanly.
- `AC-1.3`: Drizzle schema + SQL migration `0001_initial_foundation.sql` executes cleanly and `FORCE ROW LEVEL SECURITY` blocks cross-tenant reads/writes when tested under a non-superuser PostgreSQL role.
- `AC-1.4`: `LocalStorageProvider` prevents path traversal (`../`) outside the configured storage root.
- `AC-1.5`: Structured logger redacts `authorization`, `cookie`, `password`, `token`, `secret`, and `api_key` fields.
- `AC-1.6`: All 17 workspaces render cleanly at desktop (1440px) and mobile (375px) viewports with keyboard-accessible navigation, loading/empty/error states, and zero fabricated telemetry.
