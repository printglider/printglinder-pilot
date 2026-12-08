import { Controller, Headers, HttpCode, Inject, NotFoundException, Param, Post, Req, UnauthorizedException } from '@nestjs/common';
import { ApplyPaymentWebhook } from '../application/apply-payment-webhook.use-case.js';
import { PAYMENT_GATEWAY, type PaymentGateway } from '../application/payment-gateway.port.js';

/** The raw bytes are needed to check the signature: main.ts creates the app with rawBody: true. */
interface RawBodyRequest {
  rawBody?: Buffer;
}

/**
 * Step 13 of docs/flujo.md (D-103). One URL per provider, e.g. /webhooks/payments/fake; only the configured
 * provider exists. Any 2xx tells the provider "received, do not resend"; a non-2xx makes it retry later.
 */
@Controller('webhooks/payments')
export class PaymentWebhooksController {
  constructor(
    private readonly applyWebhook: ApplyPaymentWebhook,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
  ) {}

  @Post(':provider')
  @HttpCode(200)
  async receive(
    @Param('provider') provider: string,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() req: RawBodyRequest,
  ): Promise<{ received: true }> {
    if (provider !== this.gateway.provider.toLowerCase()) throw new NotFoundException({ code: 'NOT_FOUND' });
    const result = await this.applyWebhook.execute(headers, req.rawBody ?? Buffer.alloc(0));
    if (result === 'INVALID_SIGNATURE') throw new UnauthorizedException({ code: 'INVALID_SIGNATURE' });
    return { received: true };
  }
}
