import type { OrderStatus } from '@selfprint/domain';

export interface UploadContext {
  readonly status: OrderStatus;
  readonly version: number;
  /** Null until the customer asked for an upload form. */
  readonly document: { readonly uploadedAt: Date | null } | null;
}

/**
 * Port for the document side of an order (D-081). Runs inside the tenant's RLS scope.
 * Status changes use the optimistic lock of D-032.
 */
export interface DocumentRepository {
  loadUploadContext(tenantId: string, orderId: string): Promise<UploadContext | null>;

  /**
   * Records what the customer says they will upload. Asking again (another file, a retry) replaces it.
   * Returns false if the order is no longer DRAFT.
   */
  saveUploadIntent(input: {
    tenantId: string;
    orderId: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
    originalKey: string;
  }): Promise<boolean>;

  /** DRAFT -> PROCESSING and hand the document to the doc-worker, in one transaction. */
  markUploaded(input: { tenantId: string; orderId: string; expectedVersion: number; sizeBytes: number; now: Date }): Promise<boolean>;
}

export const DOCUMENT_REPOSITORY = Symbol('DOCUMENT_REPOSITORY');
