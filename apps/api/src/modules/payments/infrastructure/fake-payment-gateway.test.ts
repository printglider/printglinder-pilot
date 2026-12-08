import { describe, expect, it } from 'vitest';
import { PaymentProviderUnavailableError } from '../application/payment-gateway.port.js';
import { FAKE_SIGNATURE_HEADER, FAKE_TOKENS, FakePaymentGateway, signFakeWebhook } from './fake-payment-gateway.js';

const SECRET = 'test-webhook-secret-0123456789';
const gateway = new FakePaymentGateway(SECRET);
const request = (sourceToken: string) => ({
  idempotencyKey: 'pay-1',
  sourceToken,
  amountCents: 150,
  appFeeCents: 8,
  merchantId: null,
  referenceId: 'pay-1',
});

describe('FakePaymentGateway', () => {
  it('authorizes, declines or times out depending on the card token', async () => {
    expect(await gateway.authorize(request(FAKE_TOKENS.OK))).toEqual({ outcome: 'AUTHORIZED', providerPaymentId: 'fake_pay-1' });
    expect(await gateway.authorize(request(FAKE_TOKENS.DECLINED))).toEqual({ outcome: 'DECLINED', code: 'CARD_DECLINED' });
    expect(await gateway.authorize(request('anything'))).toEqual({ outcome: 'DECLINED', code: 'INVALID_SOURCE' });
    await expect(gateway.authorize(request(FAKE_TOKENS.UNAVAILABLE))).rejects.toBeInstanceOf(PaymentProviderUnavailableError);
  });

  it('accepts only webhooks signed with the secret', () => {
    const body = JSON.stringify({
      id: 'evt_1',
      type: 'payment.updated',
      data: { paymentId: '01960000-0000-7000-8000-000000000123', providerPaymentId: 'fake_x', status: 'CAPTURED' },
    });
    const raw = Buffer.from(body);
    expect(gateway.parseWebhook({ [FAKE_SIGNATURE_HEADER]: signFakeWebhook(SECRET, body) }, raw)).toEqual({
      eventId: 'evt_1',
      type: 'payment.updated',
      paymentId: '01960000-0000-7000-8000-000000000123',
      providerPaymentId: 'fake_x',
      status: 'CAPTURED',
      failureCode: null,
    });
    expect(gateway.parseWebhook({ [FAKE_SIGNATURE_HEADER]: signFakeWebhook('another-secret', body) }, raw)).toBeNull();
    expect(gateway.parseWebhook({}, raw)).toBeNull();
    expect(gateway.parseWebhook({ [FAKE_SIGNATURE_HEADER]: 'zz' }, raw)).toBeNull();
    // Signed but malformed: rejected too.
    const bad = '{"id":"evt_2"}';
    expect(gateway.parseWebhook({ [FAKE_SIGNATURE_HEADER]: signFakeWebhook(SECRET, bad) }, Buffer.from(bad))).toBeNull();
  });
});
