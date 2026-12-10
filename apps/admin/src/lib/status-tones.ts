import type { AdminOrderResponse, OrderStatus, PaymentStatus, ShopResponse } from '@selfprint/api-contract';
import type { Tone } from './tone';

type JobState = AdminOrderResponse['jobs'][number]['state'];

/**
 * The tone of each order, payment and print-attempt state, for the dot beside its label: done (ok), waiting for a
 * person (warn), failed (bad), or neutral and finished (idle).
 */
export const ORDER_STATUS_TONE: Record<OrderStatus, Tone> = {
  DRAFT: 'idle',
  PROCESSING: 'idle',
  READY: 'idle',
  QUOTED: 'idle',
  QUEUED: 'idle',
  PRINTING: 'ok',
  NEEDS_ATTENTION: 'warn',
  PARTIAL: 'warn',
  COMPLETED: 'ok',
  REJECTED: 'idle',
  EXPIRED: 'idle',
  CANCELLED: 'idle',
};

export const PAYMENT_STATUS_TONE: Record<PaymentStatus, Tone> = {
  PENDING: 'idle',
  AUTHORIZED: 'warn',
  CAPTURED: 'ok',
  VOIDED: 'idle',
  FAILED: 'bad',
  PARTIALLY_REFUNDED: 'idle',
  REFUNDED: 'idle',
};

export const JOB_STATE_TONE: Record<JobState, Tone> = {
  DISPATCHED: 'idle',
  RECEIVED: 'idle',
  DOWNLOADING: 'idle',
  SUBMITTED: 'idle',
  PRINTING: 'ok',
  DONE: 'ok',
  FAILED: 'bad',
  UNKNOWN: 'bad',
  REJECTED: 'bad',
};

/** The shop's own state, beside its plan: active, still being set up, or stopped by PrintGlider. */
export const SHOP_STATUS_TONE: Record<ShopResponse['status'], Tone> = { ACTIVE: 'ok', ONBOARDING: 'idle', SUSPENDED: 'bad' };
