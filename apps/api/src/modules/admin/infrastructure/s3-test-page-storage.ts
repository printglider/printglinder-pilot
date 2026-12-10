import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { cleanPdfKey, type ObjectStorage } from '@selfprint/storage';
import { OBJECT_STORAGE } from '../../../infrastructure/storage/storage.module.js';
import type { StoredTestPage, TestPageStorage } from '../application/test-page.port.js';

/**
 * The test page goes where the doc-worker leaves every sanitized PDF: the clean bucket, at the order's key (D-149).
 * The connector downloads it with the usual presigned URL (D-024). The API built it, so there is nothing to review;
 * it is the only object the API writes to the clean bucket.
 */
@Injectable()
export class S3TestPageStorage implements TestPageStorage {
  constructor(@Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage) {}

  async store(tenantId: string, orderId: string, pdf: Uint8Array): Promise<StoredTestPage> {
    const key = cleanPdfKey(tenantId, orderId);
    await this.storage.upload(this.storage.config.buckets.clean, key, pdf, 'application/pdf');
    return { key, sizeBytes: pdf.byteLength, sha256: createHash('sha256').update(pdf).digest('hex') };
  }
}
