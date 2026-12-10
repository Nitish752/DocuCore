# Deliverables 18, 19 & 20: Confidence Calibration, Deterministic Validation & HITL Review

---

## 1. Confidence Calibration & Evidence Attribution Specification (Deliverable #18)

### 1.1 Rejection of Raw LLM Self-Reported Confidence
EDIP **explicitly forbids** asking an LLM *"Output a confidence score from 0 to 100"* and treating that number as a calibrated probability. Empirical ML research demonstrates that RLHF-aligned models are systematically overconfident and poorly calibrated when verbalizing certainty, and strict JSON Schema decoding sharpens token logprobs artificially even on hallucinated strings.

### 1.2 Field-Level Evidence Record Contract
Every extracted field stores a structured evidence record:
```json
{
  "field_path": "total_amount",
  "value": "1450.00",
  "raw_text": "$1,450.00",
  "calibrated_confidence": 0.964,
  "calibration_version": "iso-v1.0",
  "source_page": 2,
  "supporting_text": "TOTAL DUE: $1,450.00",
  "bbox_norm": [0.682, 0.812, 0.895, 0.838],
  "extraction_method": "gemini-2.5-flash+layout-grounding",
  "validation_status": "VALID",
  "review_state": "UNREVIEWED",
  "signals": {
    "ocr_word_conf_min": 0.981,
    "grounding_match_score": 1.0,
    "schema_format_valid": true,
    "deterministic_rule_support": 1.0,
    "cross_pass_agreement": 1.0
  }
}
```

### 1.3 Multi-Signal Calibration Strategy
1. **Signal Extraction (5 Observable Features per Field):**
   - `S_ocr`: Minimum OCR token/word confidence across the matched source span (`1.0` for clean native digital PDF text).
   - `S_ground`: Lexical & numeric match ratio between extracted value and `DocumentLayoutIR` OCR tokens on the cited page (catches hallucinations not present in the source document!).
   - `S_norm`: Format & normalization parse cleanliness (exact ISO date/currency parse vs. ambiguous format).
   - `S_det`: Deterministic cross-field consistency support (`1.0` if arithmetic/date rules involving this field pass, `0.0` if they fail).
   - `S_consistency` *(applied on medium/high-risk or Pro-escalated fields)*: Agreement rate across dual extraction passes or slight prompt/temperature perturbation.
2. **Post-Hoc Calibrator (Isotonic Regression / Platt Scaling):**
   - Trained on a held-out calibration split (`N >= 100` labeled documents) mapping raw signal vector `S` to empirical probability `P(field_exact_match == true)`.
   - Evaluated strictly by **Expected Calibration Error (ECE)** across 10 probability bins (Target: `ECE <= 0.05`).
   - *Cold-Start Pre-Calibration Fallback (Phase 5–6 before Phase 10 calibration fit):* Conservative deterministic heuristic lower-bound `min(S_ocr, S_ground, S_det)` capped at `0.85` until empirical calibration parameters are fitted and verified.
3. **Bounding-Box Grounding Algorithm:**
   - The LLM outputs `supporting_text` and `source_page`; a deterministic fuzzy-anchor matcher aligns `supporting_text` against `DocumentLayoutIR` word boxes on `source_page` to recover exact normalized `[x1, y1, x2, y2]` coordinates—never trusting LLM-invented pixel numbers.

---

## 2. Deterministic Validation Engine Specification (Deliverable #19)

The Validation Engine executes in pure deterministic TypeScript with fixed-point decimal arithmetic (`decimal.js` / integer minor units—never IEEE-754 binary floats).

### 2.1 Core Rule Catalog (`invoice@1.0.0`)

| Rule ID | Rule Name | Deterministic Formula / Logic | Default Severity | Blocks Auto-Approve? |
| :--- | :--- | :--- | :---: | :---: |
| `VAL-INV-001` | Required Fields Present | `invoice_number`, `invoice_date`, `vendor.name`, `currency`, `total_amount` non-null & non-empty | `ERROR` | Yes |
| `VAL-INV-002` | Header Arithmetic Balance | `\|subtotal + tax + shipping - discount - total\| <= tolerance` (default `0.02`) when subtotal present | `ERROR` | Yes |
| `VAL-INV-003` | Line-Item Row Math | For each line `i`: `\|qty_i * unit_price_i - line_total_i\| <= 0.02` (when qty & unit_price present) | `ERROR` | Yes |
| `VAL-INV-004` | Line-Items Sum to Subtotal | `\|sum(line_total_i) - subtotal\| <= 0.05` (when ≥1 line item & subtotal present) | `WARNING` / `ERROR` (configurable) | Yes (if ERROR) |
| `VAL-INV-005` | Date Chronology | `due_date >= invoice_date` and `invoice_date <= today + 7 days` | `WARNING` (future >7d = `ERROR`) | Yes (if ERROR) |
| `VAL-INV-006` | Currency Validity | `currency` ∈ ISO-4217 active currency set | `ERROR` | Yes |
| `VAL-INV-007` | Duplicate File Hash | Existing tenant doc with identical `sha256_hash` | `WARNING` | Yes (routes to Review) |
| `VAL-INV-008` | Business Duplicate Invoice | Existing non-rejected tenant doc with same `(normalized_vendor_name OR vendor_tax_id, invoice_number, total_amount)` | `ERROR` | Yes |
| `VAL-INV-009` | Negative Total Guard | `total_amount > 0` for `invoice` (negative totals allowed only for `credit_note`) | `ERROR` | Yes |
| `VAL-INV-010` | Custom Tenant JSONLogic | Tenant-defined rules (e.g., `total_amount > 10000 => require PO number`) | Configurable | Configurable |

### 2.2 Contract Rules (`contract@1.0.0`)
- `VAL-CON-001`: At least 2 distinct parties extracted (`ERROR`).
- `VAL-CON-002`: `expiry_date > effective_date` when both present (`ERROR`).
- `VAL-CON-003`: `auto_renewal == true` requires `renewal_notice_days` extracted or flagged (`WARNING`).

---

## 3. Human-in-the-Loop (HITL) Review Workflow Specification (Deliverable #20)

### 3.1 Review Routing Decision Matrix

| Condition | Resulting `review_status` | Explanation |
| :--- | :--- | :--- |
| Any `ERROR` validation failure OR schema failure OR `classification == unknown` OR suspected duplicate OR `total_amount >= tenant.mandatory_review_threshold` | `MANDATORY_REVIEW` | Cannot be auto-approved; requires explicit `REVIEWER`/`ADMIN`/`OWNER` sign-off or override reason |
| Zero `ERROR` rules, `WARNING` rules present OR any required/critical field `calibrated_confidence < threshold` (default `0.90`) | `NEEDS_REVIEW` | Flagged for quick human verification of low-confidence/warned fields |
| Zero `ERROR` and zero `WARNING` rules AND all required fields `>= threshold` AND `total_amount < mandatory_review_threshold` AND tenant `stp_enabled == true` | `AUTO_APPROVED` | Straight-Through Processing (STP); ready for immediate export/webhook |

### 3.2 Side-by-Side Review Workspace UX Specification
- **Split-Pane Layout:** Left pane (55% width) = interactive multi-page PDF/image canvas with zoom, rotation, page thumbnails, and color-coded bounding-box overlays (`green` ≥0.90, `amber` 0.70–0.89, `red` <0.70 or validation error). Right pane (45% width) = structured form tabs (`Fields`, `Line Items`, `Validation Rules`, `Diff & Comments`).
- **Keyboard-First Productivity:** `Tab` cycles through *flagged/low-confidence fields only* (`Shift+Tab` reverse); clicking/focusing a field auto-scrolls left canvas to `source_page` and pulses `bbox_norm`; `Ctrl/Cmd + Enter` approves if zero unresolved `ERROR` rules (or prompts for override reason code if overriding a warning).
- **Correction Diff & Audit:** Every edit writes a `field_corrections` record preserving `original_value`, `corrected_value`, `corrected_by`, and `corrected_at`. Approving transitions `review_status -> APPROVED`, snapshots final JSON, and fires `document.approved` webhook.
