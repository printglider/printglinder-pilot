import { cleanPdfKey, previewKey, type ObjectStorage } from '@selfprint/storage';
import type { WorkerEnv } from './config.ts';
import { processDocument, type ProcessDeps } from './process-document.ts';
import type { DocumentJob, DocumentQueue } from './queue.ts';
import { Rejection } from './rejection.ts';

export type JobOutcome = 'clean' | 'rejected' | 'retry' | 'skipped';

export interface Logger {
  info(message: string, fields: Record<string, unknown>): void;
  error(message: string, fields: Record<string, unknown>): void;
}

/**
 * One document from claim to final state. S3 writes happen BEFORE the database says CLEAN, so an
 * order is never READY without its files; a crash in between only leaves files that are overwritten
 * on retry and expire anyway (D-074).
 */
export async function handleJob(
  job: DocumentJob,
  ctx: { queue: DocumentQueue; storage: ObjectStorage; env: WorkerEnv; deps: ProcessDeps; log: Logger },
): Promise<JobOutcome> {
  const { queue, storage, env, deps, log } = ctx;
  const ids = { documentId: job.documentId, orderId: job.orderId, tenantId: job.tenantId, attempt: job.attempts };

  if (job.attempts > env.MAX_ATTEMPTS) {
    // Earlier tries crashed or timed out (possibly a crafted file). Stop and let a person look.
    await queue.markRejected(job, 'PROCESSING_FAILED', null);
    log.error('document rejected after too many attempts', ids);
    return 'rejected';
  }

  try {
    const original = await storage.download(storage.config.buckets.quarantine, job.quarantineKey, env.MAX_UPLOAD_BYTES);
    const clean = await processDocument(
      original,
      { maxBytes: env.MAX_UPLOAD_BYTES, maxPages: job.maxPages, maxImagePixels: env.MAX_IMAGE_PIXELS, previewPages: env.PREVIEW_PAGES },
      deps,
    );

    const bucket = storage.config.buckets.clean;
    const cleanKey = cleanPdfKey(job.tenantId, job.orderId);
    await storage.upload(bucket, cleanKey, clean.pdf, 'application/pdf');
    await Promise.all(
      clean.previews.map((png, i) => storage.upload(bucket, previewKey(job.tenantId, job.orderId, i + 1), png, 'image/png')),
    );

    const done = await queue.markClean(job, {
      detectedType: clean.detectedType,
      cleanKey,
      cleanSizeBytes: clean.pdf.byteLength,
      sha256: clean.sha256,
      pageCount: clean.pageCount,
      previewCount: clean.previews.length,
    });
    log.info(done ? 'document clean' : 'order no longer PROCESSING; result discarded', { ...ids, pages: clean.pageCount });
    return done ? 'clean' : 'skipped';
  } catch (error) {
    if (error instanceof Rejection) {
      await queue.markRejected(job, error.reason, null);
      log.info('document rejected', { ...ids, reason: error.reason, detail: error.message });
      return 'rejected';
    }
    // Temporary or unknown: retry. Messages only, never file contents.
    log.error('document processing failed; will retry', { ...ids, error: error instanceof Error ? error.message : String(error) });
    if (job.attempts >= env.MAX_ATTEMPTS) {
      await queue.markRejected(job, 'PROCESSING_FAILED', null);
      return 'rejected';
    }
    await queue.release(job);
    return 'retry';
  }
}
