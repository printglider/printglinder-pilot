import {
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import type { AdminMeResponse, AdminOrderResponse, AttentionResponse, ResolutionResponse } from '@selfprint/api-contract';
import type { z } from 'zod';
import { ZodBody } from '../../../common/http/zod-body.pipe.js';
import { AttentionReport } from '../../sweeps/application/attention-report.use-case.js';
import type { AdminAccess } from '../application/admin-identity.port.js';
import { ADMIN_REPOSITORY, type AdminRepository, type AdminUser } from '../application/admin.repository.port.js';
import { ResolveOrder } from '../application/resolve-order.use-case.js';
import { AdminAuthGuard, CurrentAdmin, CurrentAdminUser } from './admin-auth.guard.js';
import { presentAttention, presentMe, presentOrder } from './admin-presenters.js';
import { ResolutionBody } from './admin-setup.schemas.js';

/**
 * Admin API, first part (block 6a, docs/decisiones/admin.md): who am I, what needs a person, and resolving it.
 * Every route goes through AdminAuthGuard; under /admin/tenants/:tenantId the caller is a member of that shop.
 */
@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminController {
  constructor(
    @Inject(ADMIN_REPOSITORY) private readonly admin: AdminRepository,
    private readonly attention: AttentionReport,
    private readonly resolve: ResolveOrder,
  ) {}

  /** The logged-in person and the shops they can manage, to pick one (D-112). */
  @Get('me')
  @Header('Cache-Control', 'no-store')
  async me(@CurrentAdminUser() user: AdminUser): Promise<AdminMeResponse> {
    return presentMe(user, await this.admin.findMemberships(user.id));
  }

  /** What needs a person in this shop: the same summary as the hourly report, only its own (D-114). */
  @Get('tenants/:tenantId/attention')
  @Header('Cache-Control', 'no-store')
  async attentionSummary(@CurrentAdmin() access: AdminAccess): Promise<AttentionResponse> {
    return presentAttention(await this.attention.forTenant(access.tenantId));
  }

  /** Everything needed to decide: order, payment, print attempts and history. */
  @Get('tenants/:tenantId/orders/:orderId')
  @Header('Cache-Control', 'no-store')
  async order(@CurrentAdmin() access: AdminAccess, @Param('orderId', ParseUUIDPipe) orderId: string): Promise<AdminOrderResponse> {
    const detail = await this.admin.findOrderDetail(access.tenantId, orderId);
    if (!detail) throw new NotFoundException({ code: 'ORDER_NOT_FOUND' });
    return presentOrder(detail);
  }

  /**
   * Resolve an order the system could not settle alone (D-113): CAPTURE, VOID or REPRINT.
   * 202: decided (the money moves through the outbox shortly). 409: not possible in the order's current state.
   */
  @Post('tenants/:tenantId/orders/:orderId/resolution')
  @HttpCode(202)
  async resolution(
    @CurrentAdmin() access: AdminAccess,
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body(new ZodBody(ResolutionBody)) body: z.output<typeof ResolutionBody>,
  ): Promise<ResolutionResponse> {
    const result = await this.resolve.execute(access, orderId, body.action);
    if (result.ok) return { orderId, status: result.orderStatus };
    if (result.reason === 'ORDER_NOT_FOUND') throw new NotFoundException({ code: result.reason });
    throw new ConflictException({ code: result.reason });
  }
}
