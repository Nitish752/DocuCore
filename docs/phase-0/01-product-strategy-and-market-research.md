# Deliverables 1–4: Product Vision, Customer Research, Market Analysis & MVP Selection

---

## 1. Product Vision and Positioning (Deliverable #1)

### 1.1 Product Vision
**Enterprise Document Intelligence Platform (EDIP)** converts business documents—both digital-native and scanned—into accurate, schema-validated, source-traceable, and actionable structured data through layout-aware OCR, multimodal AI extraction, deterministic business-rule validation, and auditable human-in-the-loop (HITL) review.

### 1.2 Strategic Positioning
Unlike generic LLM wrappers ("chat with your PDF") or brittle legacy template-OCR tools that break whenever a supplier changes invoice formatting, EDIP is positioned as a **Verifiable Document Intelligence SaaS**:
- **Zero Trust in Raw LLM Output:** Every extracted field carries source page/text/bounding-box evidence, a calibrated multi-signal confidence score (never raw LLM self-reported confidence), and passes through an independent deterministic validation engine before acceptance.
- **Template-Free & Schema-Versioned:** Supports long-tail unstructured layouts out of the box via versioned JSON Schemas rather than per-vendor coordinate templates.
- **Enterprise Multi-Tenant by Design:** Built from Day 1 with organization isolation, role-based access control, immutable audit trails, and configurable retention policies.

---

## 2. Problem Statement and Customer Research (Deliverable #2)

### 2.1 Core Business Problem
Organizations ingest thousands to millions of semi-structured and unstructured business documents via email attachments, supplier portals, mobile captures, and flatbed scanners. Manual keying and legacy template-OCR create compounding operational failure modes:
1. **High Operational Cost:** Industry data (Ardent Partners *State of ePayables*, cited via Tipalti/Docsumo/Hypatos) places manual invoice processing cost at **$8.00–$15.00+ per invoice**, compared to **$1.00–$3.00** (best-in-class avg ~$2.65) when automated.
2. **Slow Cycle Times & Missed Financial Discounts:** Manual AP cycle times average **8 to 18+ days**, preventing teams from capturing early-payment discounts (e.g., 2/10 Net 30) and triggering late fees.
3. **The Long-Tail Vendor Problem:** While Tier-1 suppliers use EDI/cXML, **40%–70% of invoices** arrive from long-tail vendors as non-standard PDFs, scanned paper, multi-page tables, or foreign-language documents that shatter rigid coordinate-template OCR rules.
4. **Silent Errors & Duplicate Payments:** Transcription errors and missing cross-checks lead to overpayments, wrong tax coding, and duplicate disbursements.
5. **Poor Traceability & Audit Risk:** Spreadsheets and legacy ERP attachments lack field-level provenance (which page, line, and human reviewer approved an amount).

### 2.2 Operational Reality of Accuracy
Vendor marketing claims of "99% accuracy" typically reflect clean, digital-native PDFs on header fields only. Production evidence shows:
- **Header fields** (Vendor, Invoice Date, Total) achieve **95%+** on clean inputs.
- **Line-item tables** (SKU, Description, Qty, Unit Price) drop to **80%–88%** on multi-page or scanned layouts without layout-aware parsing and arithmetic validation.
- **Industry Straight-Through Processing (STP) averages ~35%** (best-in-class ~50%–55%, modern IDP targeting higher via confidence-gated exception routing). Therefore, an enterprise IDP **must make human review fast, keyboard-driven, and evidence-linked**, rather than pretending 100% zero-touch automation exists on Day 1.

---

## 3. Market and Competitor Analysis with Sources (Deliverable #3)

### 3.1 Market Size & Growth
- **Global IDP Market Size (2025–2026):** Estimated between **$2.7B and $3.3B** across analyst reports (Grand View Research, Mordor Intelligence, Market Research Future), with projected **CAGR of 17%–33%+** driven by BFSI, supply chain, healthcare, and shift from legacy OCR to multimodal AI.
- **Key Buying Shift:** Mid-market and enterprise teams want **packaged workflow + validation UI + APIs** rather than stitching together raw cloud OCR endpoints from scratch, yet balk at $50k+/yr legacy enterprise contracts and multi-month professional services engagements.

### 3.2 Competitor Matrix (Verified 2025–2026 Public Data)

| Competitor | Category | Core Strengths | Key Weaknesses / Gaps | Pricing Benchmark |
| :--- | :--- | :--- | :--- | :--- |
| **Rossum** (acquired by Coupa) | Packaged Transactional IDP | Layout-agnostic extraction; strong AP/PO human validation UI; Coupa ecosystem synergy | High commercial entry floor; heavy enterprise sales cycle; tied increasingly to Coupa suite | Published commercial floors typically start ~**$18,000/year** (annual volume tiers) |
| **ABBYY Vantage** | Legacy Enterprise IDP | 100+ pre-trained cognitive skills; heavy-duty classification; cloud or on-prem deployment | High TCO, steep configuration complexity, enterprise-only pricing | Typically **$50,000+/year** enterprise licensing |
| **Nanonets** | Low-code IDP & Workflow | Flexible block-based workflows, custom Python blocks, fast SMB/mid-market onboarding | Credit-based pricing scales unpredictably with multi-block generative AI steps; lighter governance/audit depth | Starter plans ~**$100/month** base credits; custom growth tiers |
| **Azure AI Document Intelligence** | Cloud Developer API | Strong Read/Prebuilt Invoice models; 500 pages/mo free tier; Azure enterprise compliance | Raw API only—no built-in HITL workspace, deterministic business-rule engine, or ERP review queue | **~$1.50/1k pages** (Read), **$10/1k** (Prebuilt Invoice), **$30/1k** (Custom) |
| **AWS Textract** | Cloud Developer API | Deep AWS ecosystem integration; `AnalyzeExpense` & `AnalyzeDocument` tables/forms | Raw API only; requires significant custom engineering for calibration, validation, and review UI | **~$1.00–$10.00/1k pages** depending on forms/tables/queries |
| **Google Cloud Document AI** | Cloud Developer API | Specialized Invoice/Contract parsers; strong multilingual OCR | Raw API only; ~**$0.10/doc** (up to 10 pages) for specialized Invoice Parser gets expensive at high volume without tiering | ~**$0.10/document** (specialized parsers, tiered discounts) |

### 3.3 Competitive White Space for EDIP
1. **Transparency vs. Black-Box Confidence:** Cloud APIs and legacy tools give uncalibrated confidence scores and lack deterministic financial reconciliation out of the box. EDIP pairs **post-hoc calibrated confidence** with **deterministic math/business validation** and **exact source-page evidence**.
2. **Mid-Market Accessibility with Enterprise Governance:** Bridges the gap between raw cloud APIs (requiring 6 months of custom frontend/queue engineering) and $50k/yr legacy suites, offering self-serve schema customization, multi-tenant RBAC, and API-first export on Day 1.
3. **Provider-Independent AI Core:** Avoids single-vendor lock-in via an adapter layer supporting native multimodal LLMs (Gemini), open-source layout parsers (Docling / PaddleOCR), and fallback engines.

### 3.4 Sources Cited
- Grand View Research, Mordor Intelligence, Market Research Future — Global Intelligent Document Processing Market Size & CAGR Reports (2025–2026).
- Ardent Partners *State of ePayables* benchmarks (via Tipalti, Docsumo, Hypatos, Hyland industry analyses).
- Vendor public pricing & capability documentation: Rossum (Valitract/Gravity analyses), ABBYY Vantage (OCRComparison), Nanonets pricing documentation, Microsoft Azure AI Document Intelligence pricing, AWS Textract pricing, Google Cloud Document AI pricing.
- Open-source benchmark literature: *OmniDocBench*, *olmOCR-Bench*, IBM Research *Docling*, Baidu *PaddleOCR-VL*, Datalab *Surya/Marker*, OpenDataLab *MinerU*.

---

## 4. Target Customer Segment Evaluation & MVP Selection (Deliverable #4)

### 4.1 Weighted Segment Scoring Matrix
Criteria (1–5 scale, weighted): **Commercial Demand (25%)**, **Willingness to Pay (20%)**, **Document Availability & Standardization (20%)**, **Implementation Feasibility for MVP (20%)**, **Competitive Differentiation (15%)**.

| Segment | Demand (25%) | WTP (20%) | Doc Availability (20%) | MVP Feasibility (20%) | Differentiation (15%) | Weighted Score | Priority |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **1. Accounts Payable / Finance & Accounting (Mid-Market & Enterprise)** | 5 | 5 | 5 | 5 | 4 | **4.85** | **#1 — MVP Beachhead** |
| **2. Procurement & Supply-Chain Teams (POs, Packing/Delivery Notes)** | 4 | 4 | 4 | 4 | 4 | **4.00** | **#2 — Fast Follow (Phase 8/9)** |
| **3. Software Companies Needing IDP APIs (Embedded OEM)** | 4 | 4 | 4 | 4 | 4 | **4.00** | **#3 — API Monetization (Phase 9)** |
| **4. Legal & Contract Management Teams (MSAs, NDAs, SLAs)** | 4 | 4 | 3 | 3 | 4 | **3.60** | Phase 2 Wave (Schema v1 Ready) |
| **5. Logistics & Operations (BOLs, Customs, Freight)** | 4 | 4 | 3 | 3 | 3 | **3.45** | Post-MVP |
| **6. Document-Heavy SMEs (General Back-Office)** | 4 | 3 | 4 | 4 | 3 | **3.60** | Self-Serve Long Tail |
| **7. Insurance & Claims Operations** | 4 | 5 | 2 | 2 | 3 | **3.25** | Post-MVP (Heavy domain rules) |
| **8. HR & Recruitment (Resumes, Onboarding Forms)** | 3 | 3 | 4 | 4 | 2 | **3.20** | Low WTP / Crowded |

### 4.2 Recommended MVP Beachhead Market & Evidence-Based Rationale
- **Selected MVP Target Customer:** **Mid-Market Finance, Accounting & Accounts Payable (AP) Teams** (companies processing **1,000 to 50,000 invoices, receipts, and purchase orders per month** across 50–2,000+ suppliers).
- **Why This Beachhead Wins:**
  1. **Immediate, Quantifiable ROI:** Replacing $8–$15 manual invoice handling with ~$1–$3 automated + exception-reviewed processing pays back within 60 days; early-payment discount capture (2/10 Net 30) directly funds the software.
  2. **Deterministic Validation Showcase:** Invoices have strict mathematical invariants (`line_qty * unit_price = line_amount`, `sum(lines) = subtotal`, `subtotal + tax - discount = total`, `due_date >= invoice_date`), proving EDIP's core thesis—*LLMs extract, deterministic code verifies*—far better than fuzzy narrative documents.
  3. **Public Benchmark & Dataset Availability:** Rich public & synthetic invoice/receipt corpora (e.g., CORD, SROIE, DocVQA, Faturalar/synthetic multilingual invoices) enable rigorous, non-fabricated evaluation before customer data arrives.
  4. **Clear Land-and-Expand Path:** Once EDIP owns AP Invoices + Receipts + Purchase Orders, expanding into 3-way PO matching, Procurement delivery notes, and Legal vendor contracts (MSA/NDA schemas) requires zero platform rewrite—only new schema versions and validation rule packs.
