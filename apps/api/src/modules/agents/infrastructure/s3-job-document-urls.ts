import { Inject, Injectable } from '@nestjs/common';
import type { ObjectStorage } from '@selfprint/storage';
import { ENV, type Env } from '../../../config/env.js';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { OBJECT_STORAGE } from '../../../infrastructure/storage/storage.module.js';
import type { JobDocumentUrls } from '../application/print-job.repository.port.js';

/**
 * Presigned GET of the clean PDF for the connector (D-024). The connector has no AWS credentials;
 * the URL is its only access, to one object, for AGENT_DOCUMENT_URL_TTL_SECONDS.
 */
@Injectable()
export class S3JobDocumentUrls implements JobDocumentUrls {
  constructor(
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(ENV) private readonly env: Env,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async signedUrl(cleanKey: string): Promise<{ url: string; expiresAt: Date }> {
    const ttl = this.env.AGENT_DOCUMENT_URL_TTL_SECONDS;
    const url = await this.storage.signedDownloadUrl(this.storage.config.buckets.clean, cleanKey, ttl);
    return { url, expiresAt: new Date(this.clock.now().getTime() + ttl * 1000) };
  }
}
