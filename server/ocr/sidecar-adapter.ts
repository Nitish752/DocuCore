import { AppError } from '../lib/errors.ts';
import { parseDigitalPdf } from './pdf-parser.ts';
import type { DocumentLayoutIR, OcrProvider } from './types.ts';

export class HybridOcrService implements OcrProvider {
  public readonly providerName = 'hybrid-pdfjs-and-sidecar';
  private readonly sidecarUrl: string | undefined;

  constructor(sidecarUrl = process.env.OCR_SIDECAR_URL?.trim()) {
    this.sidecarUrl = sidecarUrl || undefined;
  }

  public async parseDocument(params: {
    buffer: Buffer;
    mimeType: string;
    maxPages?: number;
  }): Promise<DocumentLayoutIR> {
    if (params.mimeType === 'application/pdf') {
      const digitalIr = await parseDigitalPdf(params.buffer, params.maxPages);
      const hasAnyDigitalText = digitalIr.pages.some((p) => p.isDigitalText);

      if (hasAnyDigitalText) {
        return digitalIr;
      }

      if (this.sidecarUrl) {
        return this.callPythonSidecar(params.buffer, params.mimeType);
      }

      // Scanned PDF without external OCR sidecar: preserve page metadata honestly with 0 OCR confidence
      return {
        ...digitalIr,
        engineName: 'scanned-pdf-awaiting-ocr-or-vlm',
      };
    }

    // Image upload (PNG / JPEG / TIFF / WEBP)
    if (this.sidecarUrl) {
      return this.callPythonSidecar(params.buffer, params.mimeType);
    }

    return {
      pageCount: 1,
      engineName: 'image-raw-no-sidecar',
      pages: [
        {
          pageNumber: 1,
          width: 0,
          height: 0,
          isDigitalText: false,
          rotationAppliedDeg: 0,
          text: '',
          meanConfidence: 0.0,
          lines: [],
        },
      ],
      fullText: '',
      detectedLanguage: 'en',
    };
  }

  private async callPythonSidecar(buffer: Buffer, mimeType: string): Promise<DocumentLayoutIR> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);

    try {
      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), 'document');

      const response = await fetch(`${this.sidecarUrl!.replace(/\/$/, '')}/v1/ocr/parse`, {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new AppError(502, 'ERR_OCR_SIDECAR_ERROR', `OCR sidecar returned HTTP ${response.status}`);
      }

      return (await response.json()) as DocumentLayoutIR;
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(
        503,
        'ERR_OCR_SIDECAR_UNAVAILABLE',
        `Isolated OCR sidecar request failed: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
