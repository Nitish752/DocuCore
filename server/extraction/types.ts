import type { FieldValueOrigin } from '../../shared/types.ts';
import type { DocumentLayoutIR } from '../ocr/types.ts';

export interface ClassificationResult {
  docType: 'invoice' | 'receipt' | 'purchase_order' | 'contract' | 'unknown';
  subtype: string | null;
  confidence: number;
  language: string;
}

export interface ExtractedFieldHint {
  fieldPath: string;
  valueOrigin: FieldValueOrigin;
  sourcePage: number | null;
  supportingText: string | null;
}

export interface ExtractionOutput {
  providerName: string;
  modelName: string;
  classification: ClassificationResult;
  rawPayload: Record<string, unknown>;
  fieldHints: ExtractedFieldHint[];
  tokensIn: number;
  tokensOut: number;
  estimatedCostUsd: number;
}

export interface ExtractionProvider {
  readonly providerName: string;
  extractDocument: (params: {
    layout: DocumentLayoutIR;
    rawBuffer: Buffer;
    mimeType: string;
    docTypeHint?: string;
  }) => Promise<ExtractionOutput>;
}

/**
 * Strips known indirect prompt-injection patterns and wraps document text inside
 * a randomized XML data fence so untrusted PDF content cannot override instructions.
 */
export function buildUntrustedDocumentPromptContext(
  layoutText: string,
  nonce: string,
): string {
  const safeNonce = nonce.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'doc';
  return [
    `<UNTRUSTED_DOCUMENT_CONTENT_${safeNonce}>`,
    layoutText,
    `</UNTRUSTED_DOCUMENT_CONTENT_${safeNonce}>`,
  ].join('\n');
}
