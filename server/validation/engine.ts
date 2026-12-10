import Decimal from 'decimal.js';
import { isValidIsoCurrency, normalizeIsoDate } from './normalizer.ts';

export type ValidationSeverity = 'INFO' | 'WARNING' | 'ERROR';

export interface DeterministicRuleResult {
  ruleId: string;
  ruleName: string;
  severity: ValidationSeverity;
  passed: boolean;
  affectedFields: string[];
  message: string;
  details?: Record<string, unknown>;
}

export interface ValidationExecutionSummary {
  summaryStatus: 'PASSED' | 'PASSED_WITH_WARNINGS' | 'FAILED';
  hasBlockingErrors: boolean;
  hasWarnings: boolean;
  results: DeterministicRuleResult[];
}

export interface DuplicateLookupContext {
  duplicateFileDocId?: string | null;
  duplicateBusinessDocId?: string | null;
}

function parseDec(val: unknown): Decimal | null {
  if (val === null || val === undefined || val === '') return null;
  try {
    return new Decimal(String(val));
  } catch {
    return null;
  }
}

export function runDeterministicValidation(params: {
  docType: string;
  payload: Record<string, unknown>;
  duplicates?: DuplicateLookupContext;
  tolerance?: number;
}): ValidationExecutionSummary {
  const { docType, payload, duplicates } = params;
  const tolerance = new Decimal(params.tolerance ?? 0.02);
  const results: DeterministicRuleResult[] = [];

  if (docType === 'invoice') {
    validateInvoice(payload, tolerance, duplicates, results);
  } else if (docType === 'receipt') {
    validateReceipt(payload, tolerance, duplicates, results);
  } else if (docType === 'purchase_order') {
    validatePurchaseOrder(payload, tolerance, results);
  } else if (docType === 'contract') {
    validateContract(payload, results);
  } else {
    results.push({
      ruleId: 'VAL-GEN-001',
      ruleName: 'Known Document Type',
      severity: 'ERROR',
      passed: false,
      affectedFields: ['classification_type'],
      message: `Document type "${docType}" requires manual classification and schema mapping`,
    });
  }

  const hasBlockingErrors = results.some((r) => !r.passed && r.severity === 'ERROR');
  const hasWarnings = results.some((r) => !r.passed && r.severity === 'WARNING');

  const summaryStatus = hasBlockingErrors
    ? 'FAILED'
    : hasWarnings
      ? 'PASSED_WITH_WARNINGS'
      : 'PASSED';

  return {
    summaryStatus,
    hasBlockingErrors,
    hasWarnings,
    results,
  };
}

function validateInvoice(
  payload: Record<string, unknown>,
  tolerance: Decimal,
  duplicates: DuplicateLookupContext | undefined,
  results: DeterministicRuleResult[],
): void {
  const vendor = (payload.vendor as Record<string, unknown> | undefined) ?? {};
  const missing: string[] = [];
  if (!payload.invoice_number) missing.push('invoice_number');
  if (!payload.invoice_date) missing.push('invoice_date');
  if (!vendor.name) missing.push('vendor.name');
  if (!payload.currency) missing.push('currency');
  if (payload.total_amount === null || payload.total_amount === undefined) {
    missing.push('total_amount');
  }

  results.push({
    ruleId: 'VAL-INV-001',
    ruleName: 'Required Fields Present',
    severity: 'ERROR',
    passed: missing.length === 0,
    affectedFields: missing,
    message:
      missing.length === 0
        ? 'All required invoice header fields are present.'
        : `Missing required fields: ${missing.join(', ')}`,
  });

  const subtotal = parseDec(payload.subtotal_amount);
  const tax = parseDec(payload.tax_amount) ?? new Decimal(0);
  const shipping = parseDec(payload.shipping_amount) ?? new Decimal(0);
  const discount = parseDec(payload.discount_amount) ?? new Decimal(0);
  const total = parseDec(payload.total_amount);

  if (subtotal !== null && total !== null) {
    const expected = subtotal.plus(tax).plus(shipping).minus(discount);
    const diff = expected.minus(total).abs();
    const passed = diff.lessThanOrEqualTo(tolerance);
    results.push({
      ruleId: 'VAL-INV-002',
      ruleName: 'Header Arithmetic Balance',
      severity: 'ERROR',
      passed,
      affectedFields: ['subtotal_amount', 'tax_amount', 'discount_amount', 'total_amount'],
      message: passed
        ? `Header balance verified (${expected.toFixed(2)} == ${total.toFixed(2)}).`
        : `Arithmetic mismatch: computed ${expected.toFixed(2)} vs extracted total ${total.toFixed(2)} (delta ${diff.toFixed(2)}).`,
      details: { expectedTotal: expected.toFixed(2), extractedTotal: total.toFixed(2), delta: diff.toFixed(2) },
    });
  }

  const lineItems = Array.isArray(payload.line_items)
    ? (payload.line_items as Array<Record<string, unknown>>)
    : [];

  if (lineItems.length > 0) {
    const failedLines: number[] = [];
    let lineSum = new Decimal(0);
    let anyLineTotal = false;

    lineItems.forEach((line, idx) => {
      const qty = parseDec(line.quantity);
      const price = parseDec(line.unit_price);
      const lineTotal = parseDec(line.line_total);
      if (lineTotal !== null) {
        lineSum = lineSum.plus(lineTotal);
        anyLineTotal = true;
      }
      if (qty !== null && price !== null && lineTotal !== null) {
        const expectedLine = qty.times(price);
        if (expectedLine.minus(lineTotal).abs().greaterThan(tolerance)) {
          failedLines.push(idx + 1);
        }
      }
    });

    results.push({
      ruleId: 'VAL-INV-003',
      ruleName: 'Line-Item Row Math',
      severity: 'ERROR',
      passed: failedLines.length === 0,
      affectedFields: failedLines.map((n) => `line_items[${n - 1}].line_total`),
      message:
        failedLines.length === 0
          ? `Verified quantity * unit_price math across ${lineItems.length} line item(s).`
          : `Line-item math mismatch on row(s): ${failedLines.join(', ')}.`,
    });

    if (anyLineTotal && subtotal !== null) {
      const sumDiff = lineSum.minus(subtotal).abs();
      const sumPassed = sumDiff.lessThanOrEqualTo(new Decimal(0.05));
      results.push({
        ruleId: 'VAL-INV-004',
        ruleName: 'Line-Items Sum to Subtotal',
        severity: 'WARNING',
        passed: sumPassed,
        affectedFields: ['line_items', 'subtotal_amount'],
        message: sumPassed
          ? `Line-item sum (${lineSum.toFixed(2)}) matches subtotal (${subtotal.toFixed(2)}).`
          : `Line-item sum (${lineSum.toFixed(2)}) differs from subtotal (${subtotal.toFixed(2)}) by ${sumDiff.toFixed(2)}.`,
      });
    }
  }

  const invDate = normalizeIsoDate(payload.invoice_date);
  const dueDate = normalizeIsoDate(payload.due_date);
  if (invDate && dueDate) {
    const dateOk = dueDate >= invDate;
    results.push({
      ruleId: 'VAL-INV-005',
      ruleName: 'Date Chronology',
      severity: 'WARNING',
      passed: dateOk,
      affectedFields: ['invoice_date', 'due_date'],
      message: dateOk
        ? `Due date (${dueDate}) is on or after invoice date (${invDate}).`
        : `Due date (${dueDate}) precedes invoice date (${invDate}).`,
    });
  }

  const currencyStr = typeof payload.currency === 'string' ? payload.currency : null;
  const currencyOk = isValidIsoCurrency(currencyStr);
  results.push({
    ruleId: 'VAL-INV-006',
    ruleName: 'ISO-4217 Currency Validity',
    severity: 'ERROR',
    passed: currencyOk,
    affectedFields: ['currency'],
    message: currencyOk
      ? `Currency ${currencyStr} is a valid ISO-4217 code.`
      : `Invalid or missing ISO-4217 currency code: ${String(currencyStr)}.`,
  });

  if (total !== null) {
    const positiveOk = total.greaterThan(0);
    results.push({
      ruleId: 'VAL-INV-009',
      ruleName: 'Positive Payable Total Guard',
      severity: 'ERROR',
      passed: positiveOk,
      affectedFields: ['total_amount'],
      message: positiveOk
        ? 'Invoice total is strictly positive.'
        : `Invoice total (${total.toFixed(2)}) must be > 0 (use credit_note for negative balances).`,
    });
  }

  if (duplicates?.duplicateFileDocId) {
    results.push({
      ruleId: 'VAL-INV-007',
      ruleName: 'Duplicate File SHA-256 Guard',
      severity: 'WARNING',
      passed: false,
      affectedFields: ['sha256_hash'],
      message: `Identical file bytes already exist in tenant document ${duplicates.duplicateFileDocId}.`,
      details: { duplicateDocumentId: duplicates.duplicateFileDocId },
    });
  }

  if (duplicates?.duplicateBusinessDocId) {
    results.push({
      ruleId: 'VAL-INV-008',
      ruleName: 'Business Duplicate Invoice Guard',
      severity: 'ERROR',
      passed: false,
      affectedFields: ['vendor.name', 'invoice_number', 'total_amount'],
      message: `Matching vendor, invoice number, and total already exist on document ${duplicates.duplicateBusinessDocId}.`,
      details: { duplicateDocumentId: duplicates.duplicateBusinessDocId },
    });
  }
}

function validateReceipt(
  payload: Record<string, unknown>,
  tolerance: Decimal,
  duplicates: DuplicateLookupContext | undefined,
  results: DeterministicRuleResult[],
): void {
  const missing: string[] = [];
  if (!payload.merchant_name) missing.push('merchant_name');
  if (!payload.transaction_date) missing.push('transaction_date');
  if (!payload.currency) missing.push('currency');
  if (payload.total_amount === null || payload.total_amount === undefined) missing.push('total_amount');

  results.push({
    ruleId: 'VAL-REC-001',
    ruleName: 'Required Receipt Fields',
    severity: 'ERROR',
    passed: missing.length === 0,
    affectedFields: missing,
    message: missing.length === 0 ? 'Required receipt fields present.' : `Missing: ${missing.join(', ')}`,
  });

  const sub = parseDec(payload.subtotal_amount);
  const tax = parseDec(payload.tax_amount) ?? new Decimal(0);
  const tot = parseDec(payload.total_amount);
  if (sub !== null && tot !== null) {
    const diff = sub.plus(tax).minus(tot).abs();
    results.push({
      ruleId: 'VAL-REC-002',
      ruleName: 'Receipt Balance Check',
      severity: 'ERROR',
      passed: diff.lessThanOrEqualTo(tolerance),
      affectedFields: ['subtotal_amount', 'tax_amount', 'total_amount'],
      message: diff.lessThanOrEqualTo(tolerance)
        ? 'Receipt subtotal + tax matches total.'
        : `Receipt arithmetic mismatch (delta ${diff.toFixed(2)}).`,
    });
  }

  if (duplicates?.duplicateFileDocId) {
    results.push({
      ruleId: 'VAL-REC-003',
      ruleName: 'Duplicate Receipt File',
      severity: 'WARNING',
      passed: false,
      affectedFields: ['sha256_hash'],
      message: `Identical receipt already uploaded (${duplicates.duplicateFileDocId}).`,
    });
  }
}

function validatePurchaseOrder(
  payload: Record<string, unknown>,
  tolerance: Decimal,
  results: DeterministicRuleResult[],
): void {
  const vendor = (payload.vendor as Record<string, unknown> | undefined) ?? {};
  const missing: string[] = [];
  if (!payload.po_number) missing.push('po_number');
  if (!payload.issue_date) missing.push('issue_date');
  if (!vendor.name) missing.push('vendor.name');
  if (!payload.total_amount) missing.push('total_amount');

  results.push({
    ruleId: 'VAL-PO-001',
    ruleName: 'Required Purchase Order Fields',
    severity: 'ERROR',
    passed: missing.length === 0,
    affectedFields: missing,
    message: missing.length === 0 ? 'Required PO fields present.' : `Missing: ${missing.join(', ')}`,
  });

  const sub = parseDec(payload.subtotal_amount);
  const tax = parseDec(payload.tax_amount) ?? new Decimal(0);
  const tot = parseDec(payload.total_amount);
  if (sub !== null && tot !== null) {
    const diff = sub.plus(tax).minus(tot).abs();
    results.push({
      ruleId: 'VAL-PO-002',
      ruleName: 'PO Subtotal + Tax Balance',
      severity: 'ERROR',
      passed: diff.lessThanOrEqualTo(tolerance),
      affectedFields: ['subtotal_amount', 'tax_amount', 'total_amount'],
      message: diff.lessThanOrEqualTo(tolerance)
        ? 'PO totals balance.'
        : `PO math mismatch (delta ${diff.toFixed(2)}).`,
    });
  }
}

function validateContract(
  payload: Record<string, unknown>,
  results: DeterministicRuleResult[],
): void {
  const parties = Array.isArray(payload.parties) ? payload.parties : [];
  results.push({
    ruleId: 'VAL-CON-001',
    ruleName: 'Contract Parties Extracted',
    severity: 'ERROR',
    passed: Boolean(payload.contract_title) && parties.length >= 2,
    affectedFields: ['contract_title', 'parties'],
    message:
      parties.length >= 2
        ? `Extracted ${parties.length} contract parties.`
        : 'Contract baseline requires title and at least 2 parties.',
  });

  const eff = normalizeIsoDate(payload.effective_date);
  const exp = normalizeIsoDate(payload.expiry_date);
  if (eff && exp) {
    results.push({
      ruleId: 'VAL-CON-002',
      ruleName: 'Contract Date Consistency',
      severity: 'ERROR',
      passed: exp > eff,
      affectedFields: ['effective_date', 'expiry_date'],
      message: exp > eff ? 'Expiry date follows effective date.' : 'Expiry date does not follow effective date.',
    });
  }
}
