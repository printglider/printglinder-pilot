import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Header,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Post,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { IdempotencyKey, PayBody, type PayResponse } from '@selfprint/api-contract';
import type { z } from 'zod';
import { ZodBody } from '../../../common/http/zod-body.pipe.js';
import type { OrderAccessClaims } from '../../orders/application/order-access-token.js';
import { OrderAccess, OrderAccessGuard } from '../../orders/http/order-access.guard.js';
import { PayOrder } from '../application/pay-order.use-case.js';

@Controller()
export class PaymentsController {
  constructor(private readonly payOrder: PayOrder) {}

  /**
   * Steps 10-15 of docs/flujo.md: authorize the card and send the order to the printer (D-093, D-102).
   * 202 when paid; 409 when the order cannot be paid now; 422 when the card is declined (try another card with a
   * new key); 503 when the outcome is unknown (retry with the SAME key, D-100).
   */
  @Post('orders/:id/payment')
  @HttpCode(202)
  @UseGuards(OrderAccessGuard)
  @Header('Cache-Control', 'no-store')
  async pay(
    @OrderAccess() access: OrderAccessClaims,
    @Headers('idempotency-key') rawKey: string | undefined,
    @Body(new ZodBody(PayBody)) body: z.output<typeof PayBody>,
  ): Promise<PayResponse> {
    const key = IdempotencyKey.safeParse(rawKey);
    if (!key.success) throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED' });

    const result = await this.payOrder.execute({
      tenantId: access.tenantId,
      orderId: access.orderId,
      requestKey: key.data,
      sourceToken: body.sourceToken,
    });
    if (result.ok) return { orderId: access.orderId, status: result.orderStatus, payment: { status: 'AUTHORIZED' } };
    switch (result.reason) {
      case 'ORDER_NOT_FOUND':
        throw new NotFoundException({ code: result.reason });
      case 'PAYMENT_DECLINED':
        throw new UnprocessableEntityException({ code: result.reason, declineCode: result.declineCode });
      case 'PAYMENT_PROVIDER_UNAVAILABLE':
        throw new HttpException({ code: result.reason }, HttpStatus.SERVICE_UNAVAILABLE);
      default:
        throw new ConflictException({ code: result.reason });
    }
  }
}
