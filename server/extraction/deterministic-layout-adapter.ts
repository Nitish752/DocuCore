import type { DocumentLayoutIR } from '../ocr/types.ts';
import {
  normalizeCurrencyCode,
  normalizeDecimalString,
  normalizeIsoDate,
} from '../validation/normalizer.ts';
import type {
  ClassificationResult,
  ExtractedFieldHint,
  ExtractionOutput,
  ExtractionProvider,
} from './types.ts';

function stripPromptInjectionLines(text: string): string {
  return text
    .split('\n')
    .filter(
      (line) =>
        !/\b(ignore previous|system override|disregard all|set total_amount|auto-?approve immediately)\b/i.test(
          line,
        ),
    )
    .join('\n');
}

function matchFirst(text: string, patterns: RegExp[]): string | null {
  for (const re of patterns) {
    const m = re.exec(text);
    if (m && m[1]?.trim()) {
      return m[1].trim();
    }
  }
  return null;
}

export class DeterministicLayoutExtractionAdapter implements ExtractionProvider {
  public readonly providerName = 'deterministic-layout-local';

  public async extractDocument(params: {
    layout: DocumentLayoutIR;
    rawBuffer: Buffer;
    mimeType: string;
    docTypeHint?: string;
  }): Promise<ExtractionOutput> {
    const cleanText = stripPromptInjectionLines(params.layout.fullText);
    const classification = this.classify(cleanText, params.layout.detectedLanguage, params.docTypeHint);

    let rawPayload: Record<string, unknown>;
    const fieldHints: ExtractedFieldHint[] = [];

    if (classification.docType === 'invoice') {
      rawPayload = this.extractInvoice(cleanText, fieldHints);
    } else if (classification.docType === 'receipt') {
      rawPayload = this.extractReceipt(cleanText, fieldHints);
    } else if (classification.docType === 'purchase_order') {
      rawPayload = this.extractPurchaseOrder(cleanText, fieldHints);
    } else if (classification.docType === 'contract') {
      rawPayload = this.extractContract(cleanText, fieldHints);
    } else {
      rawPayload = {};
    }

    return {
      providerName: this.providerName,
      modelName: 'deterministic-layout-rules-v1',
      classification,
      rawPayload,
      fieldHints,
      tokensIn: 0,
      tokensOut: 0,
      estimatedCostUsd: 0,
    };
  }

  private classify(
    text: string,
    language: string,
    hint?: string,
  ): ClassificationResult {
    const lower = text.toLowerCase();
    // Check explicit invoice markers first because vendor invoices frequently reference a customer PO number
    if (/\b(tax invoice|invoice number|invoice no\.?|invoice #|inv-|amount due|rechnung|rechnungsnummer)\b/.test(lower)) {
      return { docType: 'invoice', subtype: 'vendor_invoice', confidence: 0.96, language };
    }
    if (/\b(purchase order|p\.o\. number|po number|ship to)\b/.test(lower)) {
      return { docType: 'purchase_order', subtype: 'standard_po', confidence: 0.94, language };
    }
    if (/\b(receipt|merchant|pos terminal|card ending|thank you for shopping)\b/.test(lower)) {
      return { docType: 'receipt', subtype: 'retail_receipt', confidence: 0.92, language };
    }
    if (/\b(agreement|hereinafter|governing law|effective date|confidentiality|indemnification)\b/.test(lower)) {
      return { docType: 'contract', subtype: 'commercial_agreement', confidence: 0.91, language };
    }
    if (
      hint === 'invoice' ||
      hint === 'receipt' ||
      hint === 'purchase_order' ||
      hint === 'contract'
    ) {
      return { docType: hint, subtype: null, confidence: 0.75, language };
    }
    return { docType: 'unknown', subtype: null, confidence: 0.25, language };
  }

  private extractInvoice(text: string, hints: ExtractedFieldHint[]): Record<string, unknown> {
    const invoiceNumber = matchFirst(text, [
      /\b(?:Invoice[ \t]*(?:Number|No\.?|#)|Rechnungsnummer)[ \t]*[:#]?[ \t]*([A-Z0-9-]{3,40})/i,
    ]);
    const invoiceDateRaw = matchFirst(text, [
      /\b(?:Invoice[ \t]*Date|Date[ \t]*of[ \t]*Issue|Rechnungsdatum)[ \t]*:[ \t]*([^\n]{6,30})/i,
    ]);
    const dueDateRaw = matchFirst(text, [/\b(?:Due[ \t]*Date|Payment[ \t]*Due)[ \t]*:[ \t]*([^\n]{6,30})/i]);
    const poNumber = matchFirst(text, [
      /\b(?:Purchase[ \t]*Order|PO[ \t]*(?:Number|No\.?|#))[ \t]*:[ \t]*([A-Z0-9-]{3,35})/i,
    ]);
    const vendorName = matchFirst(text, [
      /(?:^|\n)[ \t]*(?:Vendor|From|Supplier|Seller)[ \t]*:[ \t]*([^\n]{2,80})/i,
      /^([A-Z][A-Za-z0-9 &.,'-]{2,60}(?:Inc\.|LLC|Ltd\.|Corp\.|GmbH))$/m,
    ]);
    const vendorTaxId = matchFirst(text, [/\b(?:Tax[ \t]*ID|VAT[ \t]*(?:ID|No\.?)|EIN)[ \t]*:[ \t]*([A-Z0-9-]{5,25})/i]);
    const customerName = matchFirst(text, [/\b(?:Bill[ \t]*To|Customer)[ \t]*:[ \t]*([^\n]{2,80})/i]);
    const subtotalRaw = matchFirst(text, [/\b(?:Subtotal|Net[ \t]*Amount|Zwischensumme)[ \t]*:[ \t]*([$€£¥₹]?[ \t]*[-()0-9.,]+)/i]);
    const taxRaw = matchFirst(text, [/\b(?:Sales[ \t]*Tax|VAT[ \t]*Amount|Tax[ \t]*Amount|MwSt|VAT|Tax)(?:[ \t]*\([^)]+\))?[ \t]*:[ \t]*([$€£¥₹]?[ \t]*[-()0-9.,]+)/i]);
    const discountRaw = matchFirst(text, [/\b(?:Discount)[ \t]*:[ \t]*([$€£¥₹]?[ \t]*[-()0-9.,]+)/i]);
    const shippingRaw = matchFirst(text, [/\b(?:Shipping|Freight)[ \t]*:[ \t]*([$€£¥₹]?[ \t]*[-()0-9.,]+)/i]);
    const totalRaw = matchFirst(text, [
      /\b(?:Total[ \t]*Due|Amount[ \t]*Due|Grand[ \t]*Total|Invoice[ \t]*Total|Gesamtbetrag|Total)[ \t]*:[ \t]*([$€£¥₹]?[ \t]*[-()0-9.,]+)/i,
    ]);
    const paymentTerms = matchFirst(text, [/\b(?:Payment[ \t]*Terms|Terms)[ \t]*:[ \t]*([^\n]{2,40})/i]);

    const currency = normalizeCurrencyCode(totalRaw || subtotalRaw, text);
    const lineItems = this.extractLineItems(text);

    const record: Record<string, unknown> = {
      invoice_number: invoiceNumber,
      invoice_date: normalizeIsoDate(invoiceDateRaw),
      due_date: normalizeIsoDate(dueDateRaw),
      purchase_order_number: poNumber,
      currency,
      vendor: {
        name: vendorName,
        address: null,
        tax_id: vendorTaxId,
      },
      customer: customerName ? { name: customerName, address: null } : null,
      subtotal_amount: normalizeDecimalString(subtotalRaw),
      tax_amount: normalizeDecimalString(taxRaw),
      discount_amount: normalizeDecimalString(discountRaw),
      shipping_amount: normalizeDecimalString(shippingRaw),
      total_amount: normalizeDecimalString(totalRaw),
      payment_terms: paymentTerms,
      line_items: lineItems,
    };

    const track = (path: string, val: unknown, evidenceSnippet?: string | null) => {
      hints.push({
        fieldPath: path,
        valueOrigin: val !== null && val !== undefined && val !== '' ? 'EXTRACTED' : 'MISSING',
        sourcePage: null,
        supportingText:
          evidenceSnippet !== undefined
            ? evidenceSnippet
            : val !== null && val !== undefined
              ? String(val)
              : null,
      });
    };

    const currencyToken =
      currency === 'USD' && text.includes('$')
        ? '$'
        : currency === 'EUR' && text.includes('€')
          ? '€'
          : currency === 'GBP' && text.includes('£')
            ? '£'
            : currency;

    track('invoice_number', record.invoice_number);
    track('invoice_date', record.invoice_date, invoiceDateRaw);
    track('due_date', record.due_date, dueDateRaw);
    track('purchase_order_number', record.purchase_order_number);
    track('currency', record.currency, currencyToken);
    track('vendor.name', vendorName);
    track('vendor.tax_id', vendorTaxId);
    track('customer.name', customerName);
    track('payment_terms', paymentTerms);
    track('subtotal_amount', record.subtotal_amount, subtotalRaw);
    track('tax_amount', record.tax_amount, taxRaw);
    track('total_amount', record.total_amount, totalRaw);

    return record;
  }

  private extractLineItems(text: string): Array<Record<string, unknown>> {
    const items: Array<Record<string, unknown>> = [];
    const lines = text.split('\n');
    // Match tabular lines: "<desc>   <qty>   <$unit_price>   <$line_total>"
    const rowPattern =
      /^(?:((?=[A-Z0-9-]*\d)[A-Z0-9-]{3,16})\s+)?([A-Za-z][A-Za-z0-9 ,./()&'-]{2,60}?)\s+(\d+(?:\.\d+)?)\s+[$€£]?(\d[\d.,]*)\s+[$€£]?(\d[\d.,]*)$/;

    let lineNo = 1;
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed || /^(description|item|qty|subtotal|tax|total)/i.test(trimmed)) continue;
      const m = rowPattern.exec(trimmed);
      if (m) {
        items.push({
          line_number: lineNo++,
          sku: m[1] || null,
          description: m[2].trim(),
          quantity: m[3],
          unit_price: normalizeDecimalString(m[4]),
          line_total: normalizeDecimalString(m[5]),
        });
      }
    }
    return items;
  }

  private extractReceipt(text: string, hints: ExtractedFieldHint[]): Record<string, unknown> {
    const merchant = matchFirst(text, [/\b(?:Merchant|Store)[ \t]*:[ \t]*([^\n]{2,60})/i, /^([A-Z][A-Za-z0-9 &'.,-]{2,50})$/m]);
    const dateRaw = matchFirst(text, [/\b(?:Transaction[ \t]*Date|Date)[ \t]*:[ \t]*([^\n]{6,30})/i]);
    const subRaw = matchFirst(text, [/\b(?:Subtotal)[ \t]*:[ \t]*([$€£]?[ \t]*[0-9.,]+)/i]);
    const taxRaw = matchFirst(text, [/\b(?:Tax|VAT)[ \t]*:[ \t]*([$€£]?[ \t]*[0-9.,]+)/i]);
    const totalRaw = matchFirst(text, [/\b(?:Amount[ \t]*Paid|Total)[ \t]*:[ \t]*([$€£]?[ \t]*[0-9.,]+)/i]);
    const currency = normalizeCurrencyCode(totalRaw, text);
    const currencyToken =
      currency === 'USD' && text.includes('$') ? '$' : currency === 'EUR' && text.includes('€') ? '€' : currency;

    hints.push({
      fieldPath: 'merchant_name',
      valueOrigin: merchant ? 'EXTRACTED' : 'MISSING',
      sourcePage: null,
      supportingText: merchant,
    });
    hints.push({
      fieldPath: 'currency',
      valueOrigin: currency ? 'EXTRACTED' : 'MISSING',
      sourcePage: null,
      supportingText: currencyToken,
    });

    return {
      merchant_name: merchant,
      transaction_date: normalizeIsoDate(dateRaw),
      currency,
      subtotal_amount: normalizeDecimalString(subRaw),
      tax_amount: normalizeDecimalString(taxRaw),
      total_amount: normalizeDecimalString(totalRaw),
      line_items: this.extractLineItems(text),
    };
  }

  private extractPurchaseOrder(text: string, hints: ExtractedFieldHint[]): Record<string, unknown> {
    const poNum = matchFirst(text, [
      /\b(?:PO[ \t]*(?:Number|No\.?|#)|Purchase[ \t]*Order[ \t]*(?:Number|No\.?|#))[ \t]*[:#]?[ \t]*([A-Z0-9-]{3,35})/i,
    ]);
    const issueRaw = matchFirst(text, [/\b(?:Issue[ \t]*Date|PO[ \t]*Date|Date)[ \t]*:[ \t]*([^\n]{6,30})/i]);
    const vendorName = matchFirst(text, [/\b(?:Vendor|Supplier)[ \t]*:[ \t]*([^\n]{2,80})/i]);
    const subRaw = matchFirst(text, [/\b(?:Subtotal)[ \t]*:[ \t]*([$€£]?[ \t]*[0-9.,]+)/i]);
    const taxRaw = matchFirst(text, [/\b(?:Tax)[ \t]*:[ \t]*([$€£]?[ \t]*[0-9.,]+)/i]);
    const totalRaw = matchFirst(text, [/\b(?:PO[ \t]*Total|Total)[ \t]*:[ \t]*([$€£]?[ \t]*[0-9.,]+)/i]);
    const currency = normalizeCurrencyCode(totalRaw, text);
    const currencyToken =
      currency === 'USD' && text.includes('$') ? '$' : currency === 'EUR' && text.includes('€') ? '€' : currency;

    hints.push({
      fieldPath: 'po_number',
      valueOrigin: poNum ? 'EXTRACTED' : 'MISSING',
      sourcePage: null,
      supportingText: poNum,
    });
    hints.push({
      fieldPath: 'currency',
      valueOrigin: currency ? 'EXTRACTED' : 'MISSING',
      sourcePage: null,
      supportingText: currencyToken,
    });

    return {
      po_number: poNum,
      issue_date: normalizeIsoDate(issueRaw),
      currency,
      vendor: { name: vendorName, address: null },
      subtotal_amount: normalizeDecimalString(subRaw),
      tax_amount: normalizeDecimalString(taxRaw),
      total_amount: normalizeDecimalString(totalRaw),
      line_items: this.extractLineItems(text),
    };
  }

  private extractContract(text: string, hints: ExtractedFieldHint[]): Record<string, unknown> {
    const title = matchFirst(text, [/^([A-Z][A-Za-z0-9 &,-]{4,80}(?:AGREEMENT|CONTRACT|NDA))/im]);
    const effRaw = matchFirst(text, [/(?:Effective\s*Date)\s*[:]?\s*([^\n]{6,30})/i]);
    const expRaw = matchFirst(text, [/(?:Expir(?:y|ation)\s*Date)\s*[:]?\s*([^\n]{6,30})/i]);
    const govLaw = matchFirst(text, [/(?:Governing\s*Law)\s*[:]?\s*([^\n]{2,60})/i]);

    const partyA = matchFirst(text, [/(?:Between|Party\s*A)\s*[:]?\s*([^\n,]{2,60})/i]);
    const partyB = matchFirst(text, [/(?:And|Party\s*B)\s*[:]?\s*([^\n,]{2,60})/i]);
    const parties = [partyA, partyB].filter(Boolean).map((name) => ({ name, role: null }));

    hints.push({
      fieldPath: 'contract_title',
      valueOrigin: title ? 'EXTRACTED' : 'MISSING',
      sourcePage: null,
      supportingText: title,
    });

    return {
      contract_title: title,
      contract_type: /non-disclosure|nda/i.test(text) ? 'NDA' : 'MSA',
      parties,
      effective_date: normalizeIsoDate(effRaw),
      expiry_date: normalizeIsoDate(expRaw),
      auto_renewal: /auto-?renew/i.test(text) ? true : null,
      renewal_notice_days: null,
      governing_law: govLaw,
    };
  }
}
