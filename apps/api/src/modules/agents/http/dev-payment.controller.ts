import { ConflictException, Controller, Header, HttpCode, Inject, NotFoundException, Post, UseGuards } from '@nestjs/common';
import { ENV, type Env } from '../../../config/env.js';
import type { OrderAccessClaims } from '../../orders/application/order-access-token.js';
import { OrderAccess, OrderAccessGuard } from '../../orders/http/order-access.guard.js';
import { DispatchPrintJob } from '../application/dispatch-print-job.use-case.js';

/**
 * DEVELOPMENT ONLY (D-094): stands in for "payment authorized" until payments exist (block 4).
 * Answers 404 unless DEV_ENDPOINTS=true, which the API refuses to start with in production.
 * Block 4 deletes this controller: the payment flow calls DispatchPrintJob instead (pay = print, D-093).
 */
@Controller('dev')
export class DevPaymentController {
  constructor(
    private readonly dispatch: DispatchPrintJob,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('orders/:id/simulate-payment')
  @HttpCode(202)
  @UseGuards(OrderAccessGuard)
  @Header('Cache-Control', 'no-store')
  async simulatePayment(@OrderAccess() access: OrderAccessClaims): Promise<{ orderId: string; status: 'QUEUED'; jobId: string }> {
    if (!this.env.DEV_ENDPOINTS) throw new NotFoundException({ code: 'NOT_FOUND' });
    const result = await this.dispatch.execute({ tenantId: access.tenantId, orderId: access.orderId, actor: 'dev-simulated-payment' });
    if (!result.ok) {
      if (result.reason === 'ORDER_NOT_FOUND') throw new NotFoundException({ code: result.reason });
      throw new ConflictException({ code: result.reason });
    }
    return { orderId: access.orderId, status: 'QUEUED', jobId: result.jobId };
  }
}
