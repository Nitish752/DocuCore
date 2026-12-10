# Deliverables 27, 28, 30, 31 & 32: Cost, Risks, Roadmap, Repo Layout & DoD

---

## 1. Cost and Scalability Analysis (Deliverable #27)

### 1.1 Unit Economics Model (3-Page Invoice Assumption)
*Based on published 2025–2026 Gemini 2.5 pricing (~$0.10–$0.30/1M input, ~$0.40–$2.50/1M output) and standard container compute rates. Actual figures must be verified via Phase 10 telemetry.*

| Workload Profile | Share of Mix | OCR / Compute Cost | AI Token Cost (Flash + 15% Pro Escalation) | Storage & DB Amortized | Estimated Total COGS / 3-Page Doc |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Digital PDF (Fast Path)** | 65% | ~$0.0005 | ~$0.0025 (Flash) + ~$0.0020 (15% Pro fallback) | ~$0.0005 | **~$0.0055 / doc** |
| **Scanned PDF (Docling/PaddleOCR + VLM)** | 35% | ~$0.0040 (OCR worker) | ~$0.0040 (Flash) + ~$0.0045 (25% Pro fallback) | ~$0.0010 | **~$0.0135 / doc** |
| **Blended Production Average** | **100%** | **~$0.0017** | **~$0.0060** | **~$0.0007** | **~$0.0084 / doc** (well under **$0.025** ceiling) |

### 1.2 Commercial SaaS Gross Margin Projection (Illustrative Planning Model)
- **Growth Tier Example:** 5,000 docs/month (~15,000 pages) priced at ~$499/mo ($0.10/doc effective) → COGS ~$42–$125/mo → **75%–91% gross margin** excluding support/sales overhead.
- **Scaling Bottlenecks & Mitigations:**
  1. *OCR CPU/GPU Saturation:* Autoscale Python OCR workers independently on queue depth; keep lightweight Node API pods responsive.
  2. *PostgreSQL `document_pages` Bloat:* Store heavy rendered PNGs and `DocumentLayoutIR` JSON in S3-compatible Object Storage; keep only normalized text + `tsvector` + compact `extracted_fields` in PostgreSQL.

---

## 2. Risk Register (Deliverable #28)

| ID | Risk | Likelihood | Impact | Mitigation & Contingency |
| :--- | :--- | :---: | :---: | :--- |
| **R-01** | **Silent extraction hallucination on blurry/low-DPI scans** | High | Critical | Dual-path OCR grounding check (`S_ground`), calibrated confidence thresholds, mandatory human review on arithmetic mismatch (`VAL-INV-002`) |
| **R-02** | **Unbounded AI token cost on 100-page attachments** | Medium | High | Strict 100-page hard cap, classify using pages 1–2 only, Flash-first routing, tenant monthly page quotas |
| **R-03** | **Cross-tenant data leakage via developer bug** | Low | Critical | PostgreSQL RLS (`FORCE ROW LEVEL SECURITY`) + automated negative cross-tenant test suite blocking PR merges |
| **R-04** | **Prompt injection hidden inside supplier PDFs** | Medium | High | Untrusted XML delimiters, zero tool-calling, strict JSON Schema decoding, deterministic validation outside LLM |
| **R-05** | **OSS license contamination (GPL/AGPL)** | Medium | High | Strict MIT/Apache 2.0 allowlist in core (`Docling`, `PaddleOCR`), automated `license-checker` in CI |
| **R-06** | **AI provider rate limits or API deprecation** | Medium | Medium | `ExtractionProvider` adapter interface, exponential backoff + jitter, Flash/Pro fallback chain |
| **R-07** | **Low HITL reviewer adoption if UI feels slow** | Medium | High | Keyboard-first navigation (`Tab` between flagged fields), <200ms page jump, bounding-box overlays |

---

## 3. Phase-by-Phase Implementation Roadmap (Deliverable #30)

*The 12-phase structure (Phases 0–11) aligns cleanly with technical dependencies and risk reduction. Adjustment from generic prompt order: Security/Tenant Isolation is placed early in Phase 2 (before ingestion/AI) so every subsequent feature inherits RLS and RBAC by construction rather than retrofitting security in Phase 10.*

| Phase | Title | Key Deliverables | Dependencies | Primary Acceptance Gate |
| :---: | :--- | :--- | :--- | :--- |
| **0** | **Research & Complete Engineering Spec** | All 32 Phase 0 docs, architecture, schemas, eval plan | None | **Owner sign-off on Phase 0 package** |
| **1** | **Foundation, App Shell & Design System** | Monorepo/modular layout, React+TS design tokens, 17-workspace navigation shell, PostgreSQL + migrations setup, health checks | Phase 0 | App compiles, lints, DB migrates cleanly, all shell routes & empty/loading/error states render |
| **2** | **Auth, Organizations, Tenant Isolation & RBAC** | User auth, Orgs, Memberships, 5 RBAC roles, PostgreSQL RLS policies, Audit log service | Phase 1 | 100% pass on cross-tenant negative isolation & RBAC matrix tests |
| **3** | **Ingestion, Storage Abstraction & Jobs** | `StorageProvider` (FS/S3), magic-byte/size/SHA-256 validator, `pg-boss` job queue, Processing Monitor UI, Upload UI | Phase 2 | Upload/batch jobs persist idempotently; corrupt/oversized files cleanly rejected |
| **4** | **PDF Parsing, Preprocessing & OCR** | Digital PDF text+bbox extractor, image orientation/deskew preprocessing, Docling/PaddleOCR worker adapter, `DocumentLayoutIR` | Phase 3 | S1–S4 OCR benchmarks pass (`CER <= 1.5%` clean scan); layout IR persisted |
| **5** | **Classification & Schema-Based Extraction** | Versioned Schema Registry (`invoice@1.0.0`, `receipt@1.0.0`, `purchase_order@1.0.0`, `contract@1.0.0`), Gemini 2.5 Flash/Pro adapter, prompt-injection sandbox | Phase 4 | Strict 100% JSON schema validity; classification macro-F1 ≥ 92% on initial dev set |
| **6** | **Normalization, Evidence & Deterministic Validation** | ISO date/currency/decimal normalizer, Deterministic Validation Engine (`VAL-INV-001..010`), bbox grounding matcher, multi-signal confidence scorer | Phase 5 | 100% catch rate on fault-injected math/date/duplicate tests |
| **7** | **Human-in-the-Loop (HITL) Review Workspace** | Side-by-side canvas + bbox overlay, field jump, inline edit, diff history, approve/reject/comment, review routing policy | Phase 6 | Full Playwright E2E HITL workflow passes; keyboard accessibility verified |
| **8** | **Library, Search, Batch & Exports** | FTS (`tsvector`) + JSONB field search, Document Library filters, Batch Progress UI, JSON/CSV exports, Retention purge job | Phase 7 | Search latency ≤ 250ms p95; batch partial-success export verified |
| **9** | **APIs, Webhooks, Integrations & Usage** | Versioned `/api/v1` + scoped API keys, HMAC Webhooks + DLQ + SSRF guard, Usage/Analytics workspace, ERP/Storage connector interfaces | Phase 8 | API contract suite + webhook HMAC/retry/SSRF tests pass |
| **10** | **Evaluation, Security Hardening & Performance** | Full `EDIP-Eval-v1` benchmark (`N>=250`), Isotonic confidence calibration (`ECE <= 0.05`), load/latency tuning, security penetration checks | Phase 9 | All MVP metrics meet target gates; zero P0/P1 security findings |
| **11** | **Deployment Prep & Release Readiness** | Production Docker/IaC manifests, OpenTelemetry + alert runbooks, API docs, final Go/No-Go checklist | Phase 10 | All Definition of Done release gates signed off |

---

## 4. Target Repository & Documentation Structure (Deliverable #31)

```text
/
├── docs/
│   ├── phase-0/                # Complete Phase 0 engineering specification (Deliverables 1-32)
│   └── runbooks/               # Operational, deployment & incident playbooks (Phase 11)
├── src/                        # React + TypeScript Frontend SPA (Vite)
│   ├── components/             # Design system primitives, PDF/Canvas bbox viewer
│   ├── workspaces/             # All 17 enterprise workspaces
│   └── lib/                    # Typed API client, auth context, formatters
├── server/                     # Node.js + Express + TypeScript Control Plane & Pipeline
│   ├── api/v1/                 # Versioned REST controllers & Zod validators
│   ├── auth/                   # Session, API keys, RBAC & RLS transaction helper
│   ├── pipeline/               # 13-stage worker orchestrator & idempotency ledger
│   ├── providers/              # OcrProvider, ExtractionProvider (Gemini), StorageProvider
│   ├── validation/             # Independent deterministic rule engine & normalizers
│   ├── calibration/            # Multi-signal confidence scorer & calibrator
│   └── db/                     # PostgreSQL migrations, RLS policies & repositories
├── workers/ocr-python/         # Isolated Docling (MIT) + PaddleOCR (Apache 2.0) sidecar
├── shared/                     # Shared TypeScript domain types & versioned JSON Schemas
├── evals/                      # EDIP-Eval-v1 datasets, runners & calibration scripts
└── tests/                      # Unit, contract, security/RLS negative & Playwright E2E suites
```

---

## 5. Definition of Done (DoD) and Release Gates (Deliverable #32)

### 5.1 Story / Feature DoD
- Code compiles (`tsc --noEmit`) and passes lint (`npm run lint`) with zero errors.
- Server-side authorization + RLS tenant scoping implemented and covered by negative tests.
- Unit, integration, and UI state tests (loading, empty, error, permission-denied) pass.
- No hardcoded secrets, no unverified accuracy claims, and status labels updated accurately.

### 5.2 Commercial MVP Production Release Gate (Phase 10 → 11)
1. **Quality Gate:** `EDIP-Eval-v1` (`N >= 250`) achieves Header F1 ≥ 95% (digital) / ≥ 90% (scanned), Line-Item F1 ≥ 88%, `ECE <= 0.05`, Schema Validity `100%`, Deterministic Rule Catch `100%`.
2. **Security Gate:** Zero cross-tenant leakage in automated IDOR/RLS suite; SSRF, prompt-injection, and malformed-PDF tests pass 100%; `npm audit` / OSS license audit clean.
3. **Reliability & Cost Gate:** p95 latency ≤ 15s (digital) / ≤ 35s (scanned); blended COGS ≤ $0.025/doc verified from real token telemetry; DLQ replay verified.
4. **Compliance Honesty Gate:** Terms, privacy notices, ZDR provider config, and retention purge verified; zero unsubstantiated compliance certifications claimed in product copy.
