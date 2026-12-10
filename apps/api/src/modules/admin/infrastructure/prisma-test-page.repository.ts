import { createHash, randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@selfprint/db';
import { originalKey } from '@selfprint/storage';
import { TenantDb } from '../../../infrastructure/database/database.module.js';
import type { NewTestPage, TestPageRepository } from '../application/test-page.port.js';

/** Why the order was born QUEUED, in its history. */
export const TEST_PAGE_REASON = 'TEST_PAGE';

/**
 * A test page as rows the gateway already sends (D-149): findOpenJobs needs the order's options and a CLEAN document
 * with its key, size, hash and page count. Nothing here is new to the connector.
 */
@Injectable()
export class PrismaTestPageRepository implements TestPageRepository {
  constructor(private readonly tenantDb: TenantDb) {}

  async create(page: NewTestPage): Promise<'CREATED' | 'SHORT_CODE_TAKEN'> {
    const { tenantId, orderId, jobId } = page;
    try {
      await this.tenantDb.run(tenantId, async (tx) => {
        await tx.order.create({
          data: {
            id: orderId,
            tenantId,
            printerId: page.printerId,
            shortCode: page.shortCode,
            // Nobody gets a link to a test order. The column needs a value (D-061): the hash of a secret thrown away.
            accessTokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
            isTest: true,
            status: 'QUEUED',
            paperSize: page.options.paperSize,
            colorMode: page.options.colorMode,
            duplex: page.options.duplex,
            copies: page.options.copies,
          },
        });
        await tx.document.create({
          data: {
            tenantId,
            orderId,
            originalFilename: 'test-page.pdf',
            declaredMimeType: 'application/pdf',
            detectedMimeType: 'application/pdf',
            sizeBytes: page.document.sizeBytes,
            // There is no original: the API built the PDF. The key says where one would be; nothing reads it once CLEAN.
            quarantineKey: originalKey(tenantId, orderId),
            cleanKey: page.document.key,
            cleanSizeBytes: page.document.sizeBytes,
            sha256: page.document.sha256,
            pageCount: page.pageCount,
            scanStatus: 'CLEAN',
            uploadedAt: page.at,
            processedAt: page.at,
          },
        });
        await tx.printJob.create({
          data: {
            id: jobId,
            tenantId,
            orderId,
            printerId: page.printerId,
            agentId: page.agentId,
            attempt: 1,
            expectedImpressions: page.expectedImpressions,
          },
        });
        await tx.orderEvent.create({
          data: {
            tenantId,
            orderId,
            fromStatus: null,
            toStatus: 'QUEUED',
            actor: page.actor,
            reason: TEST_PAGE_REASON,
            data: { jobId, attempt: 1 },
          },
        });
      });
      return 'CREATED';
    } catch (error) {
      // P2002 = unique constraint violated. Every id here is new, so only (tenant_id, short_code) can collide.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return 'SHORT_CODE_TAKEN';
      throw error;
    }
  }
}
