import type { UploadForm } from '@selfprint/storage';

/**
 * Port for the customer's files in S3 (D-081). The use cases know orders, not buckets or keys:
 * the adapter decides where each file lives.
 */
export interface DocumentStorage {
  /** A form the browser posts straight to S3. S3 refuses another key, type or a bigger file. */
  createUploadForm(input: { tenantId: string; orderId: string; contentType: string; maxBytes: number; now: Date }): Promise<UploadForm>;

  /** Key where the original upload lives, stored on the document row. */
  originalKey(tenantId: string, orderId: string): string;

  /** Size of what actually reached S3, or null if nothing was uploaded. */
  uploadedSize(tenantId: string, orderId: string): Promise<number | null>;

  /** Short-lived URLs of the preview images, one per page, in page order. */
  previewUrls(tenantId: string, orderId: string, count: number): Promise<string[]>;
}

export const DOCUMENT_STORAGE = Symbol('DOCUMENT_STORAGE');
