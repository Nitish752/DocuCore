export type NormalizedBbox = [number, number, number, number]; // [x1, y1, x2, y2] in [0..1]

export interface LayoutWord {
  text: string;
  bbox: NormalizedBbox;
  confidence: number;
}

export interface LayoutLine {
  text: string;
  bbox: NormalizedBbox;
  words: LayoutWord[];
}

export interface LayoutPage {
  pageNumber: number;
  width: number;
  height: number;
  isDigitalText: boolean;
  rotationAppliedDeg: number;
  text: string;
  meanConfidence: number;
  lines: LayoutLine[];
}

export interface DocumentLayoutIR {
  pageCount: number;
  engineName: string;
  pages: LayoutPage[];
  fullText: string;
  detectedLanguage: string;
}

export interface OcrProvider {
  readonly providerName: string;
  parseDocument: (params: {
    buffer: Buffer;
    mimeType: string;
    maxPages?: number;
  }) => Promise<DocumentLayoutIR>;
}
