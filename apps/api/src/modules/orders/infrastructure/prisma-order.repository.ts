import { Injectable } from '@nestjs/common';
import { Prisma } from '@selfprint/db';
import { cents, type Cents, type PriceList } from '@selfprint/domain';
import { TenantDb } from '../../../infrastructure/database/database.module.js';
import type {
  CreateOrderResult,
  DocumentStage,
  OrderRepository,
  OrderView,
  QuoteContext,
  QuoteSnapshot,
} from '../application/order.repository.port.js';

const CUSTOMER = 'customer';

function documentStage(d: { scanStatus: 'PENDING' | 'CLEAN' | 'REJECTED'; uploadedAt: Date | null }): DocumentStage {
  if (d.scanStatus === 'CLEAN' || d.scanStatus === 'REJECTED') return d.scanStatus;
  return d.uploadedAt ? 'PROCESSING' : 'AWAITING_UPLOAD';
}

@Injectable()
export class PrismaOrderRepository implements OrderRepository {
  constructor(private readonly tenantDb: TenantDb) {}

  async create(input: { id: string; tenantId: string; printerId: string; shortCode: string; accessTokenHash: string }): Promise<CreateOrderResult> {
    try {
      return await this.tenantDb.run(input.tenantId, async (tx) => {
        const order = await tx.order.create({
          data: {
            id: input.id,
            tenantId: input.tenantId,
            printerId: input.printerId,
            shortCode: input.shortCode,
            accessTokenHash: input.accessTokenHash,
          },
          select: { id: true },
        });
        // Same transaction: the order and its first history entry exist together or not at all.
        await tx.orderEvent.create({
          data: { tenantId: input.tenantId, orderId: order.id, fromStatus: null, toStatus: 'DRAFT', actor: CUSTOMER },
        });
        return { ok: true as const, id: order.id };
      });
    } catch (error) {
      // P2002 = unique constraint violated. Only (tenant_id, short_code) can collide here.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { ok: false, reason: 'SHORT_CODE_TAKEN' };
      }
      throw error;
    }
  }

  findAccessHash(tenantId: string, orderId: string): Promise<string | null> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const row = await tx.order.findUnique({ where: { id: orderId }, select: { accessTokenHash: true } });
      return row?.accessTokenHash ?? null;
    });
  }

  findView(tenantId: string, orderId: string): Promise<OrderView | null> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const o = await tx.order.findUnique({
        where: { id: orderId },
        include: {
          printer: { select: { id: true, name: true } },
          document: {
            select: { originalFilename: true, pageCount: true, scanStatus: true, rejectReason: true, previewCount: true, uploadedAt: true },
          },
          // The latest attempt is the one the customer cares about (a declined card, then a good one).
          payments: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, failureCode: true } },
        },
      });
      if (!o) return null;

      const hasOptions = o.paperSize && o.colorMode && o.duplex !== null && o.copies !== null;
      const hasQuote = o.subtotalCents !== null && o.totalCents !== null && o.quoteExpiresAt !== null;
      return {
        id: o.id,
        shortCode: o.shortCode,
        status: o.status,
        printer: o.printer,
        document: o.document && {
          filename: o.document.originalFilename,
          stage: documentStage(o.document),
          pageCount: o.document.scanStatus === 'CLEAN' ? o.document.pageCount : null,
          rejectReason: o.document.rejectReason,
          previewCount: o.document.scanStatus === 'CLEAN' ? (o.document.previewCount ?? 0) : 0,
        },
        options: hasOptions
          ? { paperSize: o.paperSize!, colorMode: o.colorMode!, duplex: o.duplex!, copies: o.copies! }
          : null,
        quote: hasQuote
          ? {
              impressions: o.impressions!,
              unitPrice: cents(o.unitPriceCents!),
              printSubtotal: cents(o.subtotalCents! - o.minimumAdjustmentCents!),
              minimumAdjustment: cents(o.minimumAdjustmentCents!),
              subtotal: cents(o.subtotalCents!),
              tax: cents(o.taxCents!),
              total: cents(o.totalCents!),
              expiresAt: o.quoteExpiresAt!,
            }
          : null,
        payment: o.payments[0] ?? null,
      };
    });
  }

  loadQuoteContext(tenantId: string, orderId: string): Promise<QuoteContext | null> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const o = await tx.order.findUnique({
        where: { id: orderId },
        select: {
          status: true,
          version: true,
          document: { select: { pageCount: true, scanStatus: true } },
          printer: {
            select: {
              minimumOrderCents: true,
              maxPages: true,
              maxCopies: true,
              location: { select: { county: true } },
              prices: { select: { paperSize: true, colorMode: true, perImpressionCents: true } },
            },
          },
          tenant: { select: { feeBpsOverride: true, plan: { select: { feeBps: true } } } },
        },
      });
      if (!o) return null;

      const perImpression: Record<string, Record<string, Cents>> = {};
      for (const p of o.printer.prices) (perImpression[p.paperSize] ??= {})[p.colorMode] = cents(p.perImpressionCents);
      const priceList: PriceList = { perImpression, minimumOrder: cents(o.printer.minimumOrderCents) };

      return {
        status: o.status,
        version: o.version,
        pageCount: o.document?.scanStatus === 'CLEAN' ? o.document.pageCount : null,
        priceList,
        limits: { maxPages: o.printer.maxPages, maxCopies: o.printer.maxCopies },
        county: o.printer.location.county,
        feeBps: o.tenant.feeBpsOverride ?? o.tenant.plan.feeBps,
      };
    });
  }

  saveQuote(input: { tenantId: string; orderId: string; expectedVersion: number; from: QuoteContext['status']; snapshot: QuoteSnapshot }): Promise<boolean> {
    const { options, quote, feeBps, platformFeeCents, expiresAt } = input.snapshot;
    return this.tenantDb.run(input.tenantId, async (tx) => {
      // Optimistic lock: only update if nobody changed the order since we read it.
      const { count } = await tx.order.updateMany({
        where: { id: input.orderId, version: input.expectedVersion, status: input.from },
        data: {
          status: 'QUOTED',
          version: { increment: 1 },
          paperSize: options.paperSize,
          colorMode: options.colorMode,
          duplex: options.duplex,
          copies: options.copies,
          impressions: quote.impressions,
          unitPriceCents: quote.unitPrice,
          minimumAdjustmentCents: quote.minimumAdjustment,
          subtotalCents: quote.subtotal,
          taxCents: quote.tax,
          totalCents: quote.total,
          feeBps,
          platformFeeCents,
          quoteExpiresAt: expiresAt,
        },
      });
      if (count === 0) return false;
      await tx.orderEvent.create({
        data: {
          tenantId: input.tenantId,
          orderId: input.orderId,
          fromStatus: input.from,
          toStatus: 'QUOTED',
          actor: CUSTOMER,
          data: { options: { ...options }, totalCents: quote.total },
        },
      });
      return true;
    });
  }
}
