import type { DocumentLayoutIR, NormalizedBbox } from '../ocr/types.ts';

export interface EvidenceMatchResult {
  sourcePage: number | null;
  supportingText: string | null;
  bboxNorm: NormalizedBbox | null;
  groundingScore: number;
}

function normalizeToken(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9.]/g, '');
}

export function locateEvidenceInLayout(
  layout: DocumentLayoutIR,
  value: unknown,
  hintSupportingText?: string | null,
  hintPage?: number | null,
): EvidenceMatchResult {
  if (value === null || value === undefined || String(value).trim() === '') {
    return {
      sourcePage: null,
      supportingText: null,
      bboxNorm: null,
      groundingScore: 0,
    };
  }

  const targetValue = String(value).trim();
  const normTarget = normalizeToken(targetValue);
  const hintClean = hintSupportingText?.trim() || '';

  const candidatePages = hintPage
    ? [
        ...layout.pages.filter((p) => p.pageNumber === hintPage),
        ...layout.pages.filter((p) => p.pageNumber !== hintPage),
      ]
    : layout.pages;

  const currencyAliases: Record<string, string[]> = {
    USD: ['$', 'us$', 'usd'],
    EUR: ['€', 'eur'],
    GBP: ['£', 'gbp'],
    JPY: ['¥', 'jpy'],
    INR: ['₹', 'inr'],
  };
  const aliases = currencyAliases[targetValue.toUpperCase()] ?? [];

  for (const page of candidatePages) {
    // 1. Exact or substring match against reconstructed layout lines
    for (const line of page.lines) {
      if (hintClean && line.text.toLowerCase().includes(hintClean.toLowerCase())) {
        return {
          sourcePage: page.pageNumber,
          supportingText: line.text,
          bboxNorm: line.bbox,
          groundingScore: 1.0,
        };
      }
      if (line.text.toLowerCase().includes(targetValue.toLowerCase())) {
        return {
          sourcePage: page.pageNumber,
          supportingText: line.text,
          bboxNorm: line.bbox,
          groundingScore: 1.0,
        };
      }
      if (aliases.length > 0 && aliases.some((a) => line.text.toLowerCase().includes(a))) {
        return {
          sourcePage: page.pageNumber,
          supportingText: line.text,
          bboxNorm: line.bbox,
          groundingScore: 0.96,
        };
      }
    }

    // 2. Normalized token match (handles formatting differences like "$1,250.00" vs "1250.00")
    if (normTarget.length >= 2) {
      for (const line of page.lines) {
        const lineNorm = normalizeToken(line.text);
        if (lineNorm.includes(normTarget)) {
          return {
            sourcePage: page.pageNumber,
            supportingText: line.text,
            bboxNorm: line.bbox,
            groundingScore: 0.92,
          };
        }
      }

      for (const line of page.lines) {
        for (const word of line.words) {
          if (normalizeToken(word.text) === normTarget) {
            return {
              sourcePage: page.pageNumber,
              supportingText: line.text,
              bboxNorm: word.bbox,
              groundingScore: 0.95,
            };
          }
        }
      }
    }

    // 3. Fallback text search when lines array empty (e.g. raw OCR markdown)
    if (page.text && page.text.toLowerCase().includes(targetValue.toLowerCase())) {
      const matchedLine = page.text
        .split('\n')
        .find((l) => l.toLowerCase().includes(targetValue.toLowerCase()));
      return {
        sourcePage: page.pageNumber,
        supportingText: matchedLine?.trim() || targetValue,
        bboxNorm: null,
        groundingScore: 0.85,
      };
    }
  }

  return {
    sourcePage: hintPage ?? null,
    supportingText: hintClean || null,
    bboxNorm: null,
    groundingScore: 0.25,
  };
}
