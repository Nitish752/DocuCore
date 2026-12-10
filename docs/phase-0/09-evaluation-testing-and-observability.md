# Deliverables 24, 25 & 26: Evaluation Framework, Testing Strategy & Observability

---

## 1. Evaluation Dataset and Benchmark Plan (Deliverable #24)

### 1.1 Strict Reporting Protocol (Zero Fabricated Benchmarks)
- **Current Status:** `Not Verified` (Dataset acquisition & baseline harness execute in Phases 4–5 and full release benchmark in Phase 10).
- Every published accuracy or latency figure **must** report: `(1) Dataset Name & Version`, `(2) Exact Sample Size N`, `(3) Stratification Slice`, `(4) Measurement Procedure`, `(5) Model/Engine Versions`, and `(6) Date`.

### 1.2 Stratified Golden Evaluation Dataset (`EDIP-Eval-v1`, Target `N >= 250` Documents)
Built from curated open-access document corpora (e.g., CORD, SROIE, DocVQA financial subsets, CUAD contract excerpts) plus controlled synthetic invoice/PO perturbations (so layout variations and ground-truth totals are mathematically exact):

| Stratum | Target Sample `N` | Purpose & Test Conditions |
| :--- | :---: | :--- |
| **S1: Clean Digital PDFs (Invoices/POs)** | 60 | Baseline extraction, exact digital text vs. table extraction |
| **S2: Clean Scanned PDFs (300 DPI)** | 50 | OCR + multimodal layout quality on standard office scans |
| **S3: Low-Quality / Mobile Captures** | 35 | Blur, uneven lighting, shadows, JPEG compression, 150 DPI |
| **S4: Rotated / Skewed Pages** | 25 | `90° / 180° / 270°` and `±7°` skew orientation recovery |
| **S5: Multi-Page Complex Tables** | 35 | 3–15 page invoices with split tables, sub-headers, tax per line |
| **S6: Multilingual Financial Docs** | 25 | Non-English / mixed-locale dates (`DD.MM.YYYY`), comma decimals (`1.250,50 €`) |
| **S7: Legal Contracts (`contract@1.0.0`)** | 20 | Multi-page MSAs/NDAs testing dates, parties, liability caps, clauses |

### 1.3 Metric Definitions & MVP Acceptance Gates

| Metric | Formal Definition / Formula | Baseline (Expected Legacy/Raw) | MVP Target | Failure Threshold (Release Blocker) |
| :--- | :--- | :---: | :---: | :---: |
| **OCR CER** | Levenshtein char edits / ref chars (on S2–S4) | ~5%–8% (Tesseract) | ≤ 1.5% (S2), ≤ 4.0% (S3) | > 6.0% on S2/S3 |
| **OCR WER** | Word-level edit distance / ref words | ~12%–18% | ≤ 3.5% (S2), ≤ 8.0% (S3) | > 12.0% on S2/S3 |
| **Doc Classification Macro-F1** | Unweighted F1 across doc types | N/A | ≥ 96.0% | < 92.0% |
| **Critical Header Exact-Match F1** | Exact normalized match on `invoice_number`, `invoice_date`, `currency`, `total_amount`, `vendor.name` | ~82%–88% | **≥ 95.0% (S1), ≥ 90.0% (S2–S4)** | < 92.0% (S1) or < 85.0% (S2–S4) |
| **Numeric & Date Accuracy** | Exact match after decimal & ISO-8601 normalization | ~85% | **≥ 97.0% (S1), ≥ 92.0% (S2–S4)** | < 90.0% |
| **Line-Item Table Extraction** | Precision/Recall/F1 on `(description, qty, unit_price, line_total)` rows + TEDS | ~75%–82% | **≥ 88.0% F1** across S1+S5 | < 80.0% F1 |
| **JSON Schema-Validity Rate** | % responses passing strict Zod/JSON Schema without repair | ~90% (unconstrained) | **100.0%** (enforced gate) | < 99.9% |
| **Evidence Attribution Accuracy** | % fields where `source_page` is exact & `bbox_norm` IoU ≥ 0.5 (or contains ground-truth span) | N/A | **≥ 95.0%** page, **≥ 85.0%** bbox | < 90.0% page |
| **Confidence Calibration (ECE)** | 10-bin Expected Calibration Error post-isotonic fit | > 0.15 (raw LLM) | **≤ 0.05** | > 0.08 |
| **Deterministic Validation Catch Rate** | % seeded arithmetic/date/duplicate errors caught | N/A | **100.0%** | < 100.0% |
| **End-to-End Latency (p95)** | Upload complete → `ExtractionRun` ready (1–5p doc) | N/A | **≤ 15s (S1), ≤ 35s (S2)** | > 45s |
| **Processing Failure Rate** | % valid non-corrupt docs ending in `FAILED` | N/A | **≤ 1.0%** | > 2.5% |
| **Blended Cost / Document** | Total OCR + AI tokens + compute per 3-page invoice | N/A | **≤ $0.025** | > $0.05 |

### 1.4 Critical-Field Risk Focus
Average field F1 can hide catastrophic errors on `total_amount`, `currency`, or `vendor_tax_id`. Evaluation reports **per-field precision/recall**, **tail worst-decile accuracy**, and **high-value false auto-approval rate** (target: `< 0.5%` on invoices with undetected errors).

---

## 2. Testing Strategy (Deliverable #25)

1. **Unit & Property-Based Tests (`Vitest`):**
   - Deterministic Validation Engine (`decimal.js` arithmetic, multi-currency rounding, EU vs US date/decimal normalization, JSONLogic custom rules).
   - Confidence signal calculation & bounding-box text-anchor matcher.
   - Prompt-injection sanitizer & delimiter wrapper.
2. **Contract & Schema Tests:**
   - OpenAPI / Zod request-response validation across all `/api/v1` endpoints.
   - Schema immutability & SemVer upgrade compatibility tests.
3. **Security & Tenant-Isolation Negative Suite:**
   - Every endpoint tested with Cross-Tenant IDs, expired API keys, downgraded roles (`VIEWER` attempting `APPROVE`), SSRF webhook payloads, and malformed/polyglot PDFs.
4. **Pipeline Fault-Injection & Idempotency Tests:**
   - Simulate worker crash mid-OCR, Gemini `429 Rate Limit`, duplicate `Idempotency-Key` retries, and 1 corrupt file inside a 20-file batch (`PARTIAL` status verification).
5. **End-to-End Browser Tests (`Playwright`):**
   - Upload → Processing Monitor → Side-by-Side Viewer page jump & bbox overlay → Field correction diff → Approval → CSV/JSON Export & Audit History verification.

---

## 3. Observability and Operational Plan (Deliverable #26)

### 3.1 Distributed Tracing & Structured Logging
- **OpenTelemetry (`trace_id`):** Propagated from HTTP `POST /documents` → Queue Message → Preprocessing → OCR → AI Adapter → Validator → Webhook Dispatcher.
- **Structured JSON Logs (PII-Redacted):** `timestamp`, `level`, `trace_id`, `tenant_id`, `document_id`, `job_id`, `stage`, `duration_ms`, `error_code`, `provider`, `model`, `tokens_in`, `tokens_out`, `cost_usd`.

### 3.2 Service Level Indicators (SLIs) & Alerts

| SLI | Target SLO | Paging / Warning Alert Threshold |
| :--- | :---: | :--- |
| API Availability (non-5xx) | 99.9% | > 1% 5xx over 5 min |
| Pipeline Queue Age (p95 wait before worker pickup) | ≤ 10s | > 60s sustained for 5 min |
| Job Failure Rate (excluding user corrupt files) | ≤ 1.0% | > 3.0% over 15 min |
| AI Provider Error / 429 Rate | ≤ 2.0% | > 5.0% over 5 min (triggers circuit breaker / backoff) |
| Webhook DLQ Depth | 0 | > 10 messages in DLQ |

### 3.3 Operational Runbooks (Planned Phase 10–11)
- **DLQ Replay:** CLI/Admin procedure to inspect failed webhook/job payloads and replay idempotently after downstream outage recovery.
- **Model Provider Degradation:** Automatic exponential backoff + switch `ExtractionProvider` config flag from Flash to fallback tier without code deploy.
