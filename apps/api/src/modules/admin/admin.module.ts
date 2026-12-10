import { Module } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { AgentsModule } from '../agents/agents.module.js';
import { SweepsModule } from '../sweeps/sweeps.module.js';
import { ADMIN_IDENTITY, type AdminIdentityVerifier } from './application/admin-identity.port.js';
import { ADMIN_REPOSITORY } from './application/admin.repository.port.js';
import { DiscoverPrinters } from './application/discover-printers.use-case.js';
import { ManageAgents } from './application/manage-agents.use-case.js';
import { ManagePrinters } from './application/manage-printers.use-case.js';
import { PrintTestPage } from './application/print-test-page.use-case.js';
import { PrinterQrCodes } from './application/printer-qr.use-case.js';
import { ResolveOrder } from './application/resolve-order.use-case.js';
import { SHOP_SETUP_REPOSITORY } from './application/shop-setup.repository.port.js';
import { TEST_PAGE_REPOSITORY, TEST_PAGE_STORAGE } from './application/test-page.port.js';
import { AdminAgentsController } from './http/admin-agents.controller.js';
import { AdminAuthGuard } from './http/admin-auth.guard.js';
import { AdminPrintersController } from './http/admin-printers.controller.js';
import { AdminShopController } from './http/admin-shop.controller.js';
import { AdminController } from './http/admin.controller.js';
import { FakeAdminIdentity } from './infrastructure/fake-admin-identity.js';
import { PrismaAdminRepository } from './infrastructure/prisma-admin.repository.js';
import { PrismaShopSetupRepository } from './infrastructure/prisma-shop-setup.repository.js';
import { PrismaTestPageRepository } from './infrastructure/prisma-test-page.repository.js';
import { S3TestPageStorage } from './infrastructure/s3-test-page-storage.js';

/**
 * API of the shop's admin (block 6). Decisions: docs/decisiones/admin.md.
 * 6a (D-111 to D-114): login behind a port, access per shop, attention summary, order detail and resolution.
 * 6b (D-115 to D-120): roles, the shop and its locations, printers, prices, QR and connectors.
 * 8 (D-129 to D-134): searching for printers through a connector, and linking one to a printer of the shop.
 * D-149: a free test page through the printer's connector.
 */
@Module({
  // AgentsModule: DispatchPrintJob (reprint), RecordJobEvent and the gateway's notifier (connectors, test pages).
  // SweepsModule: AttentionReport.
  imports: [AgentsModule, SweepsModule],
  controllers: [AdminController, AdminShopController, AdminPrintersController, AdminAgentsController],
  providers: [
    ResolveOrder,
    ManagePrinters,
    ManageAgents,
    DiscoverPrinters,
    PrinterQrCodes,
    PrintTestPage,
    AdminAuthGuard,
    { provide: ADMIN_REPOSITORY, useClass: PrismaAdminRepository },
    { provide: SHOP_SETUP_REPOSITORY, useClass: PrismaShopSetupRepository },
    { provide: TEST_PAGE_REPOSITORY, useClass: PrismaTestPageRepository },
    { provide: TEST_PAGE_STORAGE, useClass: S3TestPageStorage },
    {
      provide: ADMIN_IDENTITY,
      inject: [ENV],
      // Clerk joins here before production (D-111); env.ts refuses "fake" there.
      useFactory: (_env: Env): AdminIdentityVerifier => new FakeAdminIdentity(),
    },
  ],
})
export class AdminModule {}
