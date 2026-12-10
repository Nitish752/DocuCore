import crypto from 'node:crypto';
import { AppError, ValidationError } from '../lib/errors.ts';

export const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/tiff',
  'image/webp',
] as const;

export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

export const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_PDF_PAGES = 100;

export interface MalwareScanVerdict {
  clean: boolean;
  reason?: string;
  scannerName: string;
}

export interface MalwareScanner {
  scan: (buffer: Buffer, mimeType: AllowedMimeType) => Promise<MalwareScanVerdict>;
}

const EICAR_SIGNATURE = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

export class SignatureMalwareScanner implements MalwareScanner {
  public async scan(buffer: Buffer, mimeType: AllowedMimeType): Promise<MalwareScanVerdict> {
    const asciiPrefix = buffer.subarray(0, Math.min(buffer.byteLength, 256 * 1024)).toString('latin1');
    if (asciiPrefix.includes(EICAR_SIGNATURE)) {
      return {
        clean: false,
        reason: 'EICAR test malware signature detected',
        scannerName: 'edip-signature-scanner',
      };
    }

    if (mimeType === 'application/pdf') {
      const fullScanSlice = buffer.subarray(0, Math.min(buffer.byteLength, 2 * 1024 * 1024)).toString('latin1');
      if (/\/(Launch|RichMedia)\b/i.test(fullScanSlice)) {
        return {
          clean: false,
          reason: 'Disallowed active PDF action (/Launch or /RichMedia) detected',
          scannerName: 'edip-signature-scanner',
        };
      }
    }

    return { clean: true, scannerName: 'edip-signature-scanner' };
  }
}

export function detectMagicMimeType(buffer: Buffer): AllowedMimeType | null {
  if (buffer.byteLength < 8) {
    return null;
  }

  // %PDF-
  if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46 && buffer[4] === 0x2d) {
    return 'application/pdf';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // TIFF: II*\0 or MM\0*
  if (
    (buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
    (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a)
  ) {
    return 'image/tiff';
  }

  // WEBP: RIFF....WEBP
  if (
    buffer.byteLength >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }

  return null;
}

export function sanitizeFilename(rawName: string): string {
  const base = rawName.split(/[/\\]/).pop() || 'document';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 180);
  return cleaned || 'document';
}

export async function validateUploadedFile(params: {
  buffer: Buffer;
  originalFilename: string;
  declaredMimeType?: string;
  scanner?: MalwareScanner;
}): Promise<{
  mimeType: AllowedMimeType;
  byteSize: number;
  sha256: string;
  sanitizedFilename: string;
}> {
  const { buffer, originalFilename, declaredMimeType } = params;
  if (!buffer || buffer.byteLength === 0) {
    throw new ValidationError('Uploaded file is empty');
  }
  if (buffer.byteLength > MAX_FILE_BYTES) {
    throw new AppError(413, 'PAYLOAD_TOO_LARGE', `File exceeds maximum allowed size of ${MAX_FILE_BYTES} bytes`);
  }

  const detectedMime = detectMagicMimeType(buffer);
  if (!detectedMime) {
    throw new AppError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'File magic bytes do not match supported PDF, PNG, JPEG, TIFF, or WEBP formats',
    );
  }

  if (
    declaredMimeType &&
    declaredMimeType !== 'application/octet-stream' &&
    declaredMimeType !== detectedMime &&
    !(declaredMimeType === 'image/jpg' && detectedMime === 'image/jpeg')
  ) {
    throw new AppError(
      415,
      'MIME_MISMATCH',
      `Declared MIME type (${declaredMimeType}) does not match inspected file header (${detectedMime})`,
    );
  }

  const scanner = params.scanner ?? new SignatureMalwareScanner();
  const verdict = await scanner.scan(buffer, detectedMime);
  if (!verdict.clean) {
    throw new AppError(422, 'MALICIOUS_FILE_REJECTED', verdict.reason || 'File failed security inspection');
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return {
    mimeType: detectedMime,
    byteSize: buffer.byteLength,
    sha256,
    sanitizedFilename: sanitizeFilename(originalFilename),
  };
}
