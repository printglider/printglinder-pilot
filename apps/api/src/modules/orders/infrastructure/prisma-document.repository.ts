import { Injectable } from '@nestjs/common';
import { TenantDb } from '../../../infrastructure/database/database.module.js';
import type { DocumentRepository, UploadContext } from '../application/document.repository.port.js';

const CUSTOMER = 'customer';

@Injectable()
export class PrismaDocumentRepository implements DocumentRepository {
  constructor(private readonly tenantDb: TenantDb) {}

  loadUploadContext(tenantId: string, orderId: string): Promise<UploadContext | null> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const o = await tx.order.findUnique({
        where: { id: orderId },
        select: { status: true, version: true, document: { select: { uploadedAt: true } } },
      });
      return o && { status: o.status, version: o.version, document: o.document };
    });
  }

  saveUploadIntent(input: {
    tenantId: string;
    orderId: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
    originalKey: string;
  }): Promise<boolean> {
    return this.tenantDb.run(input.tenantId, async (tx) => {
      // Re-read inside the transaction: the order may have moved on since the use case checked it.
      const order = await tx.order.findUnique({ where: { id: input.orderId }, select: { status: true } });
      if (order?.status !== 'DRAFT') return false;
      const fields = {
        originalFilename: input.filename,
        declaredMimeType: input.contentType,
        sizeBytes: input.sizeBytes,
        quarantineKey: input.originalKey,
        scanStatus: 'PENDING' as const,
        uploadedAt: null,
      };
      // One document per order (orders.order_id is unique): a new request replaces the previous intent.
      await tx.document.upsert({
        where: { orderId: input.orderId },
        create: { tenantId: input.tenantId, orderId: input.orderId, ...fields },
        update: fields,
      });
      return true;
    });
  }

  markUploaded(input: { tenantId: string; orderId: string; expectedVersion: number; sizeBytes: number; now: Date }): Promise<boolean> {
    return this.tenantDb.run(input.tenantId, async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id: input.orderId, version: input.expectedVersion, status: 'DRAFT' },
        data: { status: 'PROCESSING', version: { increment: 1 } },
      });
      if (count === 0) return false;
      // Real size from S3 replaces the declared one. uploaded_at is what makes the doc-worker pick it up (D-083).
      await tx.document.update({
        where: { orderId: input.orderId },
        data: { sizeBytes: input.sizeBytes, uploadedAt: input.now, attempts: 0, claimedAt: null },
      });
      await tx.orderEvent.create({
        data: { tenantId: input.tenantId, orderId: input.orderId, fromStatus: 'DRAFT', toStatus: 'PROCESSING', actor: CUSTOMER },
      });
      return true;
    });
  }
}
