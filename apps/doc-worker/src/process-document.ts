import { createHash } from 'node:crypto';
import type { UploadContentType } from '@selfprint/domain';
import { detectFileType } from './detect.ts';
import { readImageInfo } from './image-info.ts';
import type { RebuiltPdf } from './rebuild-pdf.ts';
import { Rejection } from './rejection.ts';
import type { SandboxTask } from './sandbox.ts';
import type { PdfTools } from './tools.ts';

export interface ProcessLimits {
  readonly maxBytes: number;
  readonly maxPages: number;
  readonly maxImagePixels: number;
  readonly previewPages: number;
}

export interface ProcessDeps {
  readonly tools: PdfTools;
  readonly sandbox: (task: SandboxTask) => Promise<RebuiltPdf>;
}

export interface CleanDocument {
  readonly detectedType: UploadContentType;
  readonly pdf: Uint8Array;
  readonly sha256: string;
  readonly pageCount: number;
  readonly previews: Uint8Array[];
}

/**
 * The whole check of one file, without S3 or the database (D-084):
 * real type -> size and pixel limits -> sanitized PDF -> page limit -> previews -> checksum.
 * Throws Rejection when the file is the problem; any other error means "try again later".
 */
export async function processDocument(original: Uint8Array, limits: ProcessLimits, deps: ProcessDeps): Promise<CleanDocument> {
  if (original.byteLength > limits.maxBytes) {
    throw new Rejection('FILE_TOO_LARGE', `${original.byteLength} bytes, limit ${limits.maxBytes}`);
  }
  const detectedType = detectFileType(original);
  if (!detectedType) throw new Rejection('UNSUPPORTED_TYPE', 'Not a PDF, JPEG or PNG');

  let rebuilt: RebuiltPdf;
  if (detectedType === 'application/pdf') {
    const normalized = await deps.tools.normalize(original);
    rebuilt = await deps.sandbox({ kind: 'rebuild-pdf', bytes: normalized });
  } else {
    const info = readImageInfo(original, detectedType);
    if (!info) throw new Rejection('CORRUPT', 'Image header unreadable');
    if (info.width * info.height > limits.maxImagePixels) {
      throw new Rejection('IMAGE_TOO_LARGE', `${info.width}x${info.height} px exceeds ${limits.maxImagePixels} pixels`);
    }
    rebuilt = await deps.sandbox({ kind: 'image-to-pdf', bytes: original, type: detectedType, info });
  }

  if (rebuilt.pageCount < 1) throw new Rejection('NO_PAGES', 'No pages');
  if (rebuilt.pageCount > limits.maxPages) {
    throw new Rejection('TOO_MANY_PAGES', `${rebuilt.pageCount} pages, printer limit ${limits.maxPages}`);
  }

  const previews = await deps.tools.renderPreviews(rebuilt.pdf, Math.min(rebuilt.pageCount, limits.previewPages));
  // The edge connector checks this hash after downloading, before printing (PROTOCOL.md §5).
  const sha256 = createHash('sha256').update(rebuilt.pdf).digest('hex');
  return { detectedType, pdf: rebuilt.pdf, sha256, pageCount: rebuilt.pageCount, previews };
}
