import { AppError } from '../lib/errors.ts';
import { MAX_PDF_PAGES } from '../ingestion/validator.ts';
import type { DocumentLayoutIR, LayoutLine, LayoutPage, LayoutWord, NormalizedBbox } from './types.ts';

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, Number(n.toFixed(4))));
}

function detectSimpleLanguage(text: string): string {
  if (/[äöüß]/i.test(text) || /\b(Rechnung|MwSt|Gesamtbetrag)\b/i.test(text)) return 'de';
  if (/\b(Facture|TVA|Montant)\b/i.test(text)) return 'fr';
  if (/\b(Factura|Importe|Fecha)\b/i.test(text)) return 'es';
  return 'en';
}

interface RawTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

export async function parseDigitalPdf(buffer: Buffer, maxPages = MAX_PDF_PAGES): Promise<DocumentLayoutIR> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  let loadingTask: ReturnType<typeof pdfjs.getDocument> | undefined;
  let doc: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;

  try {
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });
    doc = await loadingTask.promise;
  } catch (err) {
    if (loadingTask) {
      await loadingTask.destroy().catch(() => {});
    }
    const msg = err instanceof Error ? err.message : String(err);
    const name = err instanceof Error ? err.name : '';
    if (name === 'PasswordException' || /password/i.test(msg)) {
      throw new AppError(422, 'ERR_PASSWORD_PROTECTED', 'Encrypted or password-protected PDFs cannot be processed');
    }
    throw new AppError(422, 'ERR_CORRUPT_PDF', `Malformed or unreadable PDF document: ${msg}`);
  }

  try {
    if (doc.numPages > maxPages) {
      throw new AppError(
        422,
        'ERR_PAGE_LIMIT_EXCEEDED',
        `Document has ${doc.numPages} pages, exceeding limit of ${maxPages}`,
      );
    }

    const pages: LayoutPage[] = [];

    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.0 });
      const width = viewport.width || 612;
      const height = viewport.height || 792;
      const textContent = await page.getTextContent();

      const items = (textContent.items as Array<RawTextItem | { type?: string }>).filter(
        (it): it is RawTextItem => 'str' in it && typeof it.str === 'string' && it.str.trim().length > 0,
      );

      // Group items into visual horizontal lines sorted top-to-bottom, left-to-right
      const positioned = items.map((item) => {
        const tx = item.transform?.[4] ?? 0;
        const ty = item.transform?.[5] ?? 0;
        const itemH = Math.abs(item.height || item.transform?.[3] || 10);
        const itemW = Math.max(1, item.width || item.str.length * (itemH * 0.5));
        const yTop = height - ty - itemH;
        const bbox: NormalizedBbox = [
          clamp01(tx / width),
          clamp01(yTop / height),
          clamp01((tx + itemW) / width),
          clamp01((yTop + itemH) / height),
        ];
        return { text: item.str, yTop, xLeft: tx, bbox };
      });

      positioned.sort((a, b) => {
        if (Math.abs(a.yTop - b.yTop) > 4) {
          return a.yTop - b.yTop;
        }
        return a.xLeft - b.xLeft;
      });

      const lines: LayoutLine[] = [];
      let currentRow: typeof positioned = [];

      const flushRow = () => {
        if (currentRow.length === 0) return;
        currentRow.sort((a, b) => a.xLeft - b.xLeft);
        const words: LayoutWord[] = [];
        for (const token of currentRow) {
          const parts = token.text.trim().split(/\s+/);
          const spanWidth = Math.max(0.001, token.bbox[2] - token.bbox[0]);
          const totalChars = Math.max(1, token.text.trim().length);
          let cursor = 0;
          for (const part of parts) {
            if (!part) continue;
            const fracStart = cursor / totalChars;
            const fracEnd = (cursor + part.length) / totalChars;
            words.push({
              text: part,
              confidence: 1.0,
              bbox: [
                clamp01(token.bbox[0] + fracStart * spanWidth),
                token.bbox[1],
                clamp01(token.bbox[0] + fracEnd * spanWidth),
                token.bbox[3],
              ],
            });
            cursor += part.length + 1;
          }
        }
        const lineText = currentRow.map((r) => r.text.trim()).join(' ');
        const lineBbox: NormalizedBbox = [
          Math.min(...currentRow.map((r) => r.bbox[0])),
          Math.min(...currentRow.map((r) => r.bbox[1])),
          Math.max(...currentRow.map((r) => r.bbox[2])),
          Math.max(...currentRow.map((r) => r.bbox[3])),
        ];
        lines.push({ text: lineText, bbox: lineBbox, words });
      };

      for (const item of positioned) {
        if (currentRow.length === 0 || Math.abs(item.yTop - currentRow[0].yTop) <= 4.5) {
          currentRow.push(item);
        } else {
          flushRow();
          currentRow = [item];
        }
      }
      flushRow();

      const pageText = lines.map((l) => l.text).join('\n');
      const isDigitalText = pageText.replace(/\s+/g, '').length >= 12;

      pages.push({
        pageNumber: pageNum,
        width: Math.round(width),
        height: Math.round(height),
        isDigitalText,
        rotationAppliedDeg: page.rotate || 0,
        text: pageText,
        meanConfidence: isDigitalText ? 1.0 : 0.0,
        lines,
      });
    }

    const fullText = pages.map((p) => `--- PAGE ${p.pageNumber} ---\n${p.text}`).join('\n\n');
    return {
      pageCount: doc.numPages,
      engineName: 'pdfjs-digital-layout',
      pages,
      fullText,
      detectedLanguage: detectSimpleLanguage(fullText),
    };
  } finally {
    if (loadingTask) {
      await loadingTask.destroy().catch(() => {});
    }
  }
}
