import { Inject, Injectable } from '@nestjs/common';
import { assertOrderTransition, assertUploadAllowed, DomainError } from '@selfprint/domain';
import type { UploadForm } from '@selfprint/storage';
import { ENV, type Env } from '../../../config/env.js';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { DOCUMENT_REPOSITORY, type DocumentRepository } from './document.repository.port.js';
import { DOCUMENT_STORAGE, type DocumentStorage } from './document-storage.port.js';

/** What we keep of the customer's filename: shown back to them and to the shop, never used as a path. */
export function cleanFilename(raw: string): string {
  // Both separators: Windows browsers may send "C:\fakepath\name.pdf".
  const base = raw.split(/[\\/]/).pop() ?? '';
  // Drop control characters (newlines in logs/emails) and cap the length.
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
  return cleaned || 'document';
}

export type RequestUploadResult =
  | { readonly ok: true; readonly upload: UploadForm; readonly maxBytes: number }
  | { readonly ok: false; readonly reason: 'ORDER_NOT_FOUND' | 'CONCURRENT_UPDATE' };

/**
 * Use case (step 4 of docs/flujo.md): the customer picked a file. Check type and size, remember the
 * intent, and hand back a presigned form so the browser uploads straight to S3 (D-081).
 */
@Injectable()
export class RequestDocumentUpload {
  constructor(
    @Inject(DOCUMENT_REPOSITORY) private readonly documents: DocumentRepository,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async execute(input: {
    tenantId: string;
    orderId: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
  }): Promise<RequestUploadResult> {
    const { tenantId, orderId } = input;
    const ctx = await this.documents.loadUploadContext(tenantId, orderId);
    if (!ctx) return { ok: false, reason: 'ORDER_NOT_FOUND' };

    // Only a DRAFT order takes a file. Once processing starts, a new file means a new order (D-081). -> 409
    assertOrderTransition(ctx.status, 'PROCESSING');
    // Wrong type or too big -> 422, before anything is stored or signed.
    const contentType = assertUploadAllowed(input, this.env.MAX_UPLOAD_BYTES);

    const saved = await this.documents.saveUploadIntent({
      tenantId,
      orderId,
      filename: cleanFilename(input.filename),
      contentType,
      sizeBytes: input.sizeBytes,
      originalKey: this.storage.originalKey(tenantId, orderId),
    });
    if (!saved) return { ok: false, reason: 'CONCURRENT_UPDATE' };

    const upload = await this.storage.createUploadForm({
      tenantId,
      orderId,
      contentType,
      maxBytes: this.env.MAX_UPLOAD_BYTES,
      now: this.clock.now(),
    });
    return { ok: true, upload, maxBytes: this.env.MAX_UPLOAD_BYTES };
  }
}

export type CompleteUploadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'ORDER_NOT_FOUND' | 'UPLOAD_NOT_REQUESTED' | 'UPLOAD_NOT_FOUND' | 'CONCURRENT_UPDATE' };

/**
 * Use case (step 6): the browser says the upload finished. Trust S3, not the browser: the object
 * must exist. Then DRAFT -> PROCESSING, which hands the file to the doc-worker (D-083).
 * Idempotent: repeating it after success (a retry on a flaky connection) is not an error.
 */
@Injectable()
export class CompleteDocumentUpload {
  constructor(
    @Inject(DOCUMENT_REPOSITORY) private readonly documents: DocumentRepository,
    @Inject(DOCUMENT_STORAGE) private readonly storage: DocumentStorage,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async execute(input: { tenantId: string; orderId: string }): Promise<CompleteUploadResult> {
    const { tenantId, orderId } = input;
    const ctx = await this.documents.loadUploadContext(tenantId, orderId);
    if (!ctx) return { ok: false, reason: 'ORDER_NOT_FOUND' };
    if (ctx.status === 'PROCESSING' && ctx.document?.uploadedAt) return { ok: true };

    assertOrderTransition(ctx.status, 'PROCESSING');
    if (!ctx.document) return { ok: false, reason: 'UPLOAD_NOT_REQUESTED' };

    const size = await this.storage.uploadedSize(tenantId, orderId);
    if (size === null) return { ok: false, reason: 'UPLOAD_NOT_FOUND' };
    // S3 already enforced the limit through the signed policy; this guards against a misconfigured bucket.
    if (size > this.env.MAX_UPLOAD_BYTES) {
      throw new DomainError('FILE_TOO_LARGE', `Uploaded ${size} bytes, limit is ${this.env.MAX_UPLOAD_BYTES}`);
    }

    const saved = await this.documents.markUploaded({
      tenantId,
      orderId,
      expectedVersion: ctx.version,
      sizeBytes: size,
      now: this.clock.now(),
    });
    return saved ? { ok: true } : { ok: false, reason: 'CONCURRENT_UPDATE' };
  }
}
