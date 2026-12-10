# Phase 0 — Master Index & Engineering Traceability Matrix

**Product:** Enterprise Document Intelligence Platform (EDIP)  
**Phase Status:** Phase 0 — Specification & Research (`Draft Complete — Pending Owner Approval`)  
**Implementation Status:** `Not Implemented` (No application code has been written; Phase 0 specification only)  

---

## 1. Document Status Taxonomy

Every capability, architecture element, integration, and metric in this repository strictly uses one of the following status labels:

| Label | Meaning |
| :--- | :--- |
| **Implemented** | Code exists in the repository and executes as specified. |
| **Simulated** | Behavior is mocked or emulated for demonstration/testing only. |
| **Planned** | Specified in Phase 0 and assigned to a future delivery phase. |
| **Not Implemented** | Not yet built; no production code exists. |
| **Verified** | Tested against reproducible automated suites or ground-truth evaluation datasets with recorded evidence. |
| **Not Verified** | Specified or proposed; empirical evidence has not yet been collected. |

**Current Global State (End of Phase 0):** All software components are **Planned / Not Implemented**, and all target metrics are **Not Verified** (baseline targets pending Phase 1–10 implementation and Phase 10 golden-dataset evaluation).

---

## 2. Phase 0 Deliverables Inventory (Items 1–32)

| # | Required Deliverable | Document Location | Status |
| :--- | :--- | :--- | :--- |
| 1 | Product vision and positioning | `01-product-strategy-and-market-research.md` (§1) | Complete (Spec) |
| 2 | Problem statement and customer research | `01-product-strategy-and-market-research.md` (§2) | Complete (Spec) |
| 3 | Market and competitor analysis with sources | `01-product-strategy-and-market-research.md` (§3) | Complete (Spec) |
| 4 | Target customer and MVP selection | `01-product-strategy-and-market-research.md` (§4) | Complete (Spec) |
| 5 | Product requirements document (PRD) | `02-prd-requirements-and-scope.md` (§1) | Complete (Spec) |
| 6 | Functional requirements | `02-prd-requirements-and-scope.md` (§2) | Complete (Spec) |
| 7 | Non-functional requirements | `02-prd-requirements-and-scope.md` (§3) | Complete (Spec) |
| 8 | User personas and workflows | `02-prd-requirements-and-scope.md` (§4) | Complete (Spec) |
| 9 | Complete feature inventory | `02-prd-requirements-and-scope.md` (§5) | Complete (Spec) |
| 10 | MVP scope and explicit exclusions | `02-prd-requirements-and-scope.md` (§6) | Complete (Spec) |
| 11 | User stories and acceptance criteria | `02-prd-requirements-and-scope.md` (§7) | Complete (Spec) |
| 12 | System architecture | `03-system-architecture-and-adrs.md` (§1–§4) | Complete (Spec) |
| 13 | Technology evaluation and decision records | `03-system-architecture-and-adrs.md` (§5) | Complete (Spec) |
| 14 | Database and domain model | `04-database-and-domain-model.md` (§1–§5) | Complete (Spec) |
| 15 | Document-processing pipeline specification | `05-pipeline-ocr-and-extraction-specs.md` (§1) | Complete (Spec) |
| 16 | OCR and extraction strategy | `05-pipeline-ocr-and-extraction-specs.md` (§2) | Complete (Spec) |
| 17 | Extraction schema design | `05-pipeline-ocr-and-extraction-specs.md` (§3) | Complete (Spec) |
| 18 | Confidence and evidence specification | `06-confidence-validation-and-hitl-specs.md` (§1) | Complete (Spec) |
| 19 | Validation engine specification | `06-confidence-validation-and-hitl-specs.md` (§2) | Complete (Spec) |
| 20 | Human-review workflow specification | `06-confidence-validation-and-hitl-specs.md` (§3) | Complete (Spec) |
| 21 | API specification | `07-api-and-integration-spec.md` (§1–§6) | Complete (Spec) |
| 22 | Security threat model | `08-security-privacy-and-governance.md` (§1) | Complete (Spec) |
| 23 | Privacy and data-governance plan | `08-security-privacy-and-governance.md` (§2) | Complete (Spec) |
| 24 | Evaluation dataset and benchmark plan | `09-evaluation-testing-and-observability.md` (§1) | Complete (Spec) |
| 25 | Testing strategy | `09-evaluation-testing-and-observability.md` (§2) | Complete (Spec) |
| 26 | Observability and operational plan | `09-evaluation-testing-and-observability.md` (§3) | Complete (Spec) |
| 27 | Cost and scalability analysis | `10-cost-scalability-risks-and-roadmap.md` (§1) | Complete (Spec) |
| 28 | Risk register | `10-cost-scalability-risks-and-roadmap.md` (§2) | Complete (Spec) |
| 29 | Architecture decision records (ADRs) | `03-system-architecture-and-adrs.md` (§6) | Complete (Spec) |
| 30 | Phase-by-phase implementation roadmap | `10-cost-scalability-risks-and-roadmap.md` (§3) | Complete (Spec) |
| 31 | Repository and documentation structure | `10-cost-scalability-risks-and-roadmap.md` (§4) | Complete (Spec) |
| 32 | Definition of Done and release gates | `10-cost-scalability-risks-and-roadmap.md` (§5) | Complete (Spec) |

---

## 3. End-to-End Engineering Traceability Chain

`Business Need → Requirement → Metric → Target → Design → Implementation (Phase) → Evaluation → Evidence`

| Business Need | Requirement ID | Metric | Target (MVP Gate) | Design Component | Delivery Phase | Evaluation Method |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Eliminate manual invoice data entry & slow cycle time | `FR-010`, `FR-020`, `FR-025` | End-to-end doc latency (1–5 page invoice); Header exact-match F1 | p95 ≤ 15s (digital), ≤ 35s (scanned); Header F1 ≥ 95.0% (digital), ≥ 90.0% (scanned) | Dual-path PDF + OCR/VLM pipeline & Gemini structured adapter | Phase 4–5 | Golden Eval Dataset (`N=200` stratified invoices) |
| Prevent silent arithmetic & financial posting errors | `FR-030`, `FR-031` | Deterministic validation catch rate; JSON schema-validity rate | 100% deterministic catch on seeded math faults; 100% strict schema gate | Independent Deterministic Validation Engine (`subtotal+tax-discount==total`, line-item math, duplicate hash) | Phase 6 | Unit/property test suite + fault-injected invoice set |
| Ensure human oversight & full source auditability | `FR-035`, `FR-040`, `FR-041` | Evidence source-page attribution accuracy; ECE (Confidence Calibration) | ≥ 96% page attribution accuracy; ECE ≤ 0.05 post-calibration | Multi-signal calibrator + Side-by-side HITL Review Workspace | Phase 6–7 | Post-hoc calibration validation split + HITL E2E tests |
| Guarantee strict B2B SaaS multi-tenant data isolation | `FR-002`, `NFR-010` | Cross-tenant read/write leakage rate | 0 cross-tenant leaks across automated penetration/IDOR test suite | PostgreSQL Row-Level Security (RLS) + server-derived `tenant_id` + tenant-prefixed object storage | Phase 2, 10 | Negative authorization test suite across API & DB layers |
| Maintain sustainable unit economics at scale | `NFR-030` | Blended COGS per 3-page invoice | ≤ $0.025 / document (excl. storage overhead) | Digital text fast-path + Flash-first / Pro-escalation routing | Phase 4–5, 10 | Cost telemetry & token-metering test harness |
