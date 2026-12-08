import { DomainError } from '../shared/domain-error.ts';

/**
 * What a customer may upload (D-082). The browser declares the type; the doc-worker later checks
 * the real type from the file's first bytes, so a lie here only ends in a rejected document.
 */
export const UPLOAD_CONTENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export type UploadContentType = (typeof UPLOAD_CONTENT_TYPES)[number];

/** 25 MiB: a long scanned PDF fits; anything bigger is almost always a mistake on a phone over 4G. */
export const DEFAULT_MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export interface UploadRequest {
  readonly contentType: string;
  readonly sizeBytes: number;
}

export function isUploadContentType(value: string): value is UploadContentType {
  return (UPLOAD_CONTENT_TYPES as readonly string[]).includes(value);
}

export function assertUploadAllowed(request: UploadRequest, maxBytes: number = DEFAULT_MAX_UPLOAD_BYTES): UploadContentType {
  if (!isUploadContentType(request.contentType)) {
    throw new DomainError('UNSUPPORTED_FILE_TYPE', `Type ${request.contentType} is not accepted`);
  }
  if (!Number.isInteger(request.sizeBytes) || request.sizeBytes < 1) {
    throw new DomainError('FILE_TOO_LARGE', `Size must be a positive integer, got ${request.sizeBytes}`);
  }
  if (request.sizeBytes > maxBytes) {
    throw new DomainError('FILE_TOO_LARGE', `File has ${request.sizeBytes} bytes, limit is ${maxBytes}`);
  }
  return request.contentType;
}

/**
 * Why the doc-worker refused a file. Stored in documents.reject_reason and shown by the checkout
 * (it switches on the code, never on a message).
 */
export const DOCUMENT_REJECT_REASONS = [
  'UNSUPPORTED_TYPE', // the bytes are not a PDF, JPEG or PNG, whatever the browser said
  'FILE_TOO_LARGE', // bigger than allowed once actually uploaded
  'TOO_MANY_PAGES', // more pages than the printer's limit
  'NO_PAGES', // a PDF with zero pages
  'ENCRYPTED', // needs a password to open
  'CORRUPT', // cannot be read or repaired
  'IMAGE_TOO_LARGE', // too many pixels: would exhaust memory when decoded
  'PROCESSING_FAILED', // failed or timed out several times; a person should look at the logs
] as const;
export type DocumentRejectReason = (typeof DOCUMENT_REJECT_REASONS)[number];

/** Narrows documents.reject_reason (a text column written by the doc-worker) to the list the checkout knows. */
export function isDocumentRejectReason(value: string): value is DocumentRejectReason {
  return (DOCUMENT_REJECT_REASONS as readonly string[]).includes(value);
}
