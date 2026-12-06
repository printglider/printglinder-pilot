import { Inject, Injectable } from '@nestjs/common';
import { originalKey, previewKey, type ObjectStorage, type UploadForm } from '@selfprint/storage';
import { ENV, type Env } from '../../../config/env.js';
import { OBJECT_STORAGE } from '../../../infrastructure/storage/storage.module.js';
import type { DocumentStorage } from '../application/document-storage.port.js';

/** DocumentStorage on S3: originals in the quarantine bucket, sanitized output in the clean bucket (D-074). */
@Injectable()
export class S3DocumentStorage implements DocumentStorage {
  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(ENV) private readonly env: Env,
  ) {}

  createUploadForm(input: { tenantId: string; orderId: string; contentType: string; maxBytes: number; now: Date }): Promise<UploadForm> {
    return this.storage.createUploadForm({
      bucket: this.storage.config.buckets.quarantine,
      key: originalKey(input.tenantId, input.orderId),
      contentType: input.contentType,
      maxBytes: input.maxBytes,
      expiresInSeconds: this.env.UPLOAD_URL_TTL_SECONDS,
      now: input.now,
    });
  }

  originalKey(tenantId: string, orderId: string): string {
    return originalKey(tenantId, orderId);
  }

  uploadedSize(tenantId: string, orderId: string): Promise<number | null> {
    return this.storage.sizeOf(this.storage.config.buckets.quarantine, originalKey(tenantId, orderId));
  }

  previewUrls(tenantId: string, orderId: string, count: number): Promise<string[]> {
    const bucket = this.storage.config.buckets.clean;
    return Promise.all(
      Array.from({ length: count }, (_, i) =>
        this.storage.signedDownloadUrl(bucket, previewKey(tenantId, orderId, i + 1), this.env.PREVIEW_URL_TTL_SECONDS),
      ),
    );
  }
}
