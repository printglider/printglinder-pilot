import type { PrintOptions } from '@selfprint/domain';

/** The PDF of a test page once stored where the connector downloads printable PDFs from. */
export interface StoredTestPage {
  readonly key: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

/** Stores the PDF in the clean bucket at the order's key, like every PDF that reaches a printer (D-149). */
export interface TestPageStorage {
  store(tenantId: string, orderId: string, pdf: Uint8Array): Promise<StoredTestPage>;
}

export const TEST_PAGE_STORAGE = Symbol('TEST_PAGE_STORAGE');

export interface NewTestPage {
  readonly tenantId: string;
  readonly orderId: string;
  readonly jobId: string;
  readonly shortCode: string;
  readonly printerId: string;
  readonly agentId: string;
  readonly options: PrintOptions;
  readonly pageCount: number;
  readonly expectedImpressions: number;
  readonly document: StoredTestPage;
  /** `user:<id>`: who asked for it, as the order's history says it. */
  readonly actor: string;
  readonly at: Date;
}

/**
 * Writes a test page as what the connector already prints: an order born QUEUED and marked isTest, its CLEAN document
 * and its DISPATCHED job, with the first entry of the order's history, in one transaction (D-149).
 */
export interface TestPageRepository {
  create(page: NewTestPage): Promise<'CREATED' | 'SHORT_CODE_TAKEN'>;
}

export const TEST_PAGE_REPOSITORY = Symbol('TEST_PAGE_REPOSITORY');
