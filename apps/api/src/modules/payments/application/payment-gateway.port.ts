/**
 * The payment provider, behind one interface (D-099): the fake one today, Square or Stripe once chosen.
 * Only this port knows a provider exists; the use cases speak in our own terms.
 *
 * Every call carries an idempotency key, so a retry after a timeout never charges twice: the provider
 * answers the second call with the result of the first (Square `idempotency_key`, Stripe `Idempotency-Key`).
 */
export type PaymentProviderName = 'FAKE' | 'SQUARE' | 'STRIPE';

export interface AuthorizeRequest {
  /** Our payment id: the same attempt always sends the same key (D-100). */
  readonly idempotencyKey: string;
  /** Card token created in the browser by the provider's SDK. The card number never reaches the API. */
  readonly sourceToken: string;
  readonly amountCents: number;
  /** Platform commission, taken by the provider from the shop's payout (Square app_fee_money). */
  readonly appFeeCents: number;
  /** The shop's account at the provider (after OAuth). Null for the fake provider. */
  readonly merchantId: string | null;
  /** Shown in the shop's provider dashboard, and echoed back in webhooks to find the payment. */
  readonly referenceId: string;
}

export type AuthorizeResult =
  | { readonly outcome: 'AUTHORIZED'; readonly providerPaymentId: string }
  /** The provider answered: no. `code` is stable and safe to show (CARD_DECLINED, INSUFFICIENT_FUNDS...). */
  | { readonly outcome: 'DECLINED'; readonly code: string };

/**
 * What the provider knows about an authorization we started (D-107), found by our idempotency key / referenceId.
 * Used when our call got no answer and no webhook arrived.
 */
export type LookupResult =
  | { readonly outcome: 'AUTHORIZED'; readonly providerPaymentId: string }
  | { readonly outcome: 'DECLINED'; readonly code: string }
  /** The provider has no payment with that key: the card was never authorized (or not yet). */
  | { readonly outcome: 'NOT_FOUND' };

export interface SettleRequest {
  readonly providerPaymentId: string;
  readonly idempotencyKey: string;
}

/** A webhook, already verified and translated. */
export interface PaymentWebhookEvent {
  /** The provider's event id: the same event can arrive several times (D-103). */
  readonly eventId: string;
  readonly type: string;
  /** Our payment id, as sent in `referenceId`. */
  readonly paymentId: string;
  readonly providerPaymentId: string;
  readonly status: 'AUTHORIZED' | 'CAPTURED' | 'VOIDED' | 'FAILED';
  readonly failureCode: string | null;
}

export interface PaymentGateway {
  readonly provider: PaymentProviderName;
  /** Holds the money on the card without charging it (delayed capture). */
  authorize(request: AuthorizeRequest): Promise<AuthorizeResult>;
  /**
   * Asks the provider what happened to an authorization whose answer we never got (D-107).
   * Square: search payments by reference_id; Stripe: search PaymentIntents by metadata. Throws
   * PaymentProviderUnavailableError when the provider does not answer.
   */
  lookup(request: { readonly idempotencyKey: string; readonly referenceId: string }): Promise<LookupResult>;
  /** Charges what was authorized. */
  capture(request: SettleRequest): Promise<void>;
  /** Releases the hold: the customer pays nothing. */
  void(request: SettleRequest): Promise<void>;
  /** Checks the signature of a webhook. Null when the signature is missing or wrong. */
  parseWebhook(headers: Readonly<Record<string, string | string[] | undefined>>, rawBody: Buffer): PaymentWebhookEvent | null;
}

/**
 * The provider did not answer, or answered with a server error: we do not know whether the card was authorized.
 * The payment stays PENDING; a retry with the same key, or the webhook, settles it (D-100).
 */
export class PaymentProviderUnavailableError extends Error {
  override readonly name = 'PaymentProviderUnavailableError';
}

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');
