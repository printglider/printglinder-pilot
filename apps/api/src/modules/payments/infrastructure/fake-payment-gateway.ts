import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  PaymentProviderUnavailableError,
  type AuthorizeRequest,
  type AuthorizeResult,
  type PaymentGateway,
  type PaymentWebhookEvent,
  type SettleRequest,
} from '../application/payment-gateway.port.js';

/**
 * Card tokens the fake provider understands (D-099). The checkout uses them in development instead of the
 * provider's SDK; anything else is declined as INVALID_SOURCE.
 */
export const FAKE_TOKENS = {
  OK: 'fake-ok',
  DECLINED: 'fake-declined',
  INSUFFICIENT_FUNDS: 'fake-insufficient-funds',
  /** The provider does not answer: the payment stays PENDING (D-100). */
  UNAVAILABLE: 'fake-unavailable',
} as const;

export const FAKE_SIGNATURE_HEADER = 'x-fake-signature';

const FakeWebhookBody = z.strictObject({
  id: z.string().min(1).max(200),
  type: z.literal('payment.updated'),
  data: z.strictObject({
    paymentId: z.uuid(),
    providerPaymentId: z.string().min(1).max(200),
    status: z.enum(['AUTHORIZED', 'CAPTURED', 'VOIDED', 'FAILED']),
    failureCode: z.string().max(100).nullable().default(null),
  }),
});

/** HMAC-SHA256 of the raw body, hex. Exported so tests and the local simulator can sign webhooks. */
export function signFakeWebhook(secret: string, rawBody: string | Buffer): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

/**
 * A payment provider with no network: the API refuses it in production (env.ts). Deterministic, so a retry
 * with the same idempotency key gets the same provider id, as with a real provider.
 */
export class FakePaymentGateway implements PaymentGateway {
  readonly provider = 'FAKE' as const;

  constructor(private readonly webhookSecret: string) {}

  async authorize(request: AuthorizeRequest): Promise<AuthorizeResult> {
    switch (request.sourceToken) {
      case FAKE_TOKENS.OK:
        return { outcome: 'AUTHORIZED', providerPaymentId: `fake_${request.idempotencyKey}` };
      case FAKE_TOKENS.DECLINED:
        return { outcome: 'DECLINED', code: 'CARD_DECLINED' };
      case FAKE_TOKENS.INSUFFICIENT_FUNDS:
        return { outcome: 'DECLINED', code: 'INSUFFICIENT_FUNDS' };
      case FAKE_TOKENS.UNAVAILABLE:
        throw new PaymentProviderUnavailableError('fake provider: simulated timeout');
      default:
        return { outcome: 'DECLINED', code: 'INVALID_SOURCE' };
    }
  }

  async capture(_request: SettleRequest): Promise<void> {}

  async void(_request: SettleRequest): Promise<void> {}

  parseWebhook(headers: Readonly<Record<string, string | string[] | undefined>>, rawBody: Buffer): PaymentWebhookEvent | null {
    const given = headers[FAKE_SIGNATURE_HEADER];
    if (typeof given !== 'string' || !/^[0-9a-f]{64}$/.test(given)) return null;
    const expected = signFakeWebhook(this.webhookSecret, rawBody);
    if (!timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'))) return null;

    let json: unknown;
    try {
      json = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return null;
    }
    const parsed = FakeWebhookBody.safeParse(json);
    if (!parsed.success) return null;
    const { id, type, data } = parsed.data;
    return { eventId: id, type, ...data };
  }
}
