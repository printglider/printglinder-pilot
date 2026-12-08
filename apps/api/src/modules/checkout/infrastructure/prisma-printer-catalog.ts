import { Injectable } from '@nestjs/common';
import { TenantDb } from '../../../infrastructure/database/database.module.js';
import type { CheckoutPrinterRecord, PrinterCatalog } from '../application/printer-catalog.port.js';

/** Adapter: implements the port with Prisma. Runs under the tenant taken from the verified QR. */
@Injectable()
export class PrismaPrinterCatalog implements PrinterCatalog {
  constructor(private readonly tenantDb: TenantDb) {}

  findForCheckout(tenantId: string, printerId: string): Promise<CheckoutPrinterRecord | null> {
    return this.tenantDb.run(tenantId, async (tx) => {
      const p = await tx.printer.findUnique({
        where: { id: printerId },
        select: {
          id: true,
          name: true,
          enabled: true,
          status: true,
          agentId: true,
          ippUri: true,
          qrVersion: true,
          minimumOrderCents: true,
          maxPages: true,
          maxCopies: true,
          tenant: { select: { name: true, status: true } },
          location: { select: { name: true, city: true } },
          prices: { select: { paperSize: true, colorMode: true, perImpressionCents: true } },
        },
      });
      if (!p) return null;
      return {
        id: p.id,
        name: p.name,
        enabled: p.enabled,
        status: p.status,
        linked: p.agentId !== null && p.ippUri !== null,
        qrVersion: p.qrVersion,
        minimumOrderCents: p.minimumOrderCents,
        maxPages: p.maxPages,
        maxCopies: p.maxCopies,
        tenantActive: p.tenant.status === 'ACTIVE',
        shopName: p.tenant.name,
        locationName: p.location.name,
        city: p.location.city,
        prices: p.prices,
      };
    });
  }
}
