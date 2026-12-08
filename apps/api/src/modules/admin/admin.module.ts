import { Module } from '@nestjs/common';
import { ENV, type Env } from '../../config/env.js';
import { AgentsModule } from '../agents/agents.module.js';
import { SweepsModule } from '../sweeps/sweeps.module.js';
import { ADMIN_IDENTITY, type AdminIdentityVerifier } from './application/admin-identity.port.js';
import { ADMIN_REPOSITORY } from './application/admin.repository.port.js';
import { ResolveOrder } from './application/resolve-order.use-case.js';
import { AdminAuthGuard } from './http/admin-auth.guard.js';
import { AdminController } from './http/admin.controller.js';
import { FakeAdminIdentity } from './infrastructure/fake-admin-identity.js';
import { PrismaAdminRepository } from './infrastructure/prisma-admin.repository.js';

/**
 * API of the shop's admin (block 6). Decisions: docs/decisiones/admin.md (D-111 to D-114).
 * 6a: login behind a port, access per shop, attention summary, order detail and resolution.
 */
@Module({
  imports: [AgentsModule, SweepsModule], // DispatchPrintJob (reprint); AttentionReport
  controllers: [AdminController],
  providers: [
    ResolveOrder,
    AdminAuthGuard,
    { provide: ADMIN_REPOSITORY, useClass: PrismaAdminRepository },
    {
      provide: ADMIN_IDENTITY,
      inject: [ENV],
      // Clerk joins here before production (D-111); env.ts refuses "fake" there.
      useFactory: (_env: Env): AdminIdentityVerifier => new FakeAdminIdentity(),
    },
  ],
})
export class AdminModule {}
