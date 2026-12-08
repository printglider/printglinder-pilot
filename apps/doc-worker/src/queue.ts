import { assertOrderTransition, type DocumentRejectReason, type UploadContentType } from '@selfprint/domain';
import type { PrismaClient } from '@selfprint/db';

/** A document taken by this worker. */
export interface DocumentJob {
  readonly documentId: string;
  readonly tenantId: string;
  readonly orderId: string;
  readonly quarantineKey: string;
  /** Including this one. Above MAX_ATTEMPTS the document is rejected without processing. */
  readonly attempts: number;
  readonly maxPages: number;
}

const ACTOR = 'doc-worker';

/**
 * The documents table IS the queue (D-083): no separate queue system for this step.
 *
 * - A document is waiting when scan_status = PENDING, uploaded_at is set and its order is PROCESSING.
 * - `claim` takes the oldest one with FOR UPDATE SKIP LOCKED, so several workers never take the same row.
 * - The claim is a lease: claimed_at + LEASE. If a worker dies mid-file (out of memory, container
 *   killed), the lease expires and another worker retries it. attempts counts every try.
 *
 * Connects as selfprint_system (BYPASSRLS): the worker serves every shop (D-047).
 */
export class DocumentQueue {
  private readonly db: PrismaClient;
  private readonly leaseSeconds: number;

  constructor(db: PrismaClient, leaseSeconds: number) {
    this.db = db;
    this.leaseSeconds = leaseSeconds;
  }

  async claim(): Promise<DocumentJob | null> {
    const rows = await this.db.$queryRaw<
      { id: string; tenant_id: string; order_id: string; quarantine_key: string; attempts: number; max_pages: number }[]
    >`
      UPDATE documents d
         SET attempts = d.attempts + 1, claimed_at = now()
        FROM orders o, printers p
       WHERE d.id = (
               SELECT d2.id
                 FROM documents d2
                 JOIN orders o2 ON o2.id = d2.order_id
                WHERE d2.scan_status = 'PENDING'
                  AND d2.uploaded_at IS NOT NULL
                  AND o2.status = 'PROCESSING'
                  AND (d2.claimed_at IS NULL OR d2.claimed_at < now() - make_interval(secs => ${this.leaseSeconds}))
                ORDER BY d2.uploaded_at
                LIMIT 1
                FOR UPDATE OF d2 SKIP LOCKED
             )
         AND o.id = d.order_id
         AND p.id = o.printer_id
      RETURNING d.id, d.tenant_id, d.order_id, d.quarantine_key, d.attempts, p.max_pages`;
    const r = rows[0];
    return r
      ? {
          documentId: r.id,
          tenantId: r.tenant_id,
          orderId: r.order_id,
          quarantineKey: r.quarantine_key,
          attempts: r.attempts,
          maxPages: r.max_pages,
        }
      : null;
  }

  /** File is clean: document CLEAN and order PROCESSING -> READY, with its history entry, atomically. */
  async markClean(
    job: DocumentJob,
    result: { detectedType: UploadContentType; cleanKey: string; cleanSizeBytes: number; sha256: string; pageCount: number; previewCount: number },
  ): Promise<boolean> {
    assertOrderTransition('PROCESSING', 'READY');
    return this.finish(job, 'READY', { pageCount: result.pageCount }, {
      scanStatus: 'CLEAN',
      detectedMimeType: result.detectedType,
      cleanKey: result.cleanKey,
      cleanSizeBytes: result.cleanSizeBytes,
      sha256: result.sha256,
      pageCount: result.pageCount,
      previewCount: result.previewCount,
    });
  }

  /** File refused for good: document REJECTED with its reason, order PROCESSING -> REJECTED. */
  async markRejected(job: DocumentJob, reason: DocumentRejectReason, detectedType: string | null): Promise<boolean> {
    assertOrderTransition('PROCESSING', 'REJECTED');
    return this.finish(job, 'REJECTED', { reason }, { scanStatus: 'REJECTED', rejectReason: reason, detectedMimeType: detectedType });
  }

  /** A temporary failure: free the lease now so the next poll retries (attempts already counted). */
  async release(job: DocumentJob): Promise<void> {
    await this.db.document.updateMany({ where: { id: job.documentId, scanStatus: 'PENDING' }, data: { claimedAt: null } });
  }

  private finish(
    job: DocumentJob,
    to: 'READY' | 'REJECTED',
    eventData: Record<string, string | number>,
    document: Record<string, string | number | null>,
  ): Promise<boolean> {
    return this.db.$transaction(async (tx) => {
      // Only if the order is still PROCESSING (it could have been cancelled meanwhile).
      const { count } = await tx.order.updateMany({
        where: { id: job.orderId, status: 'PROCESSING' },
        data: { status: to, version: { increment: 1 } },
      });
      if (count === 0) return false;
      await tx.document.update({
        where: { id: job.documentId },
        data: { ...document, processedAt: new Date(), claimedAt: null },
      });
      await tx.orderEvent.create({
        data: { tenantId: job.tenantId, orderId: job.orderId, fromStatus: 'PROCESSING', toStatus: to, actor: ACTOR, data: eventData },
      });
      return true;
    });
  }
}
