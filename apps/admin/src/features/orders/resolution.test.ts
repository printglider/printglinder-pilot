import type { AdminOrderResponse } from '@selfprint/api-contract';
import { describe, expect, it } from 'vitest';
import { ERROR_TEXT } from '@/lib/api/error-messages';
import { actorLabel, availableResolutions, getOrderError, resolveOrderError, staleOrderAfter } from './resolution';

const ID = '01930000-0000-7000-8000-0000000000aa';

function order(status: AdminOrderResponse['status'], payment: AdminOrderResponse['payment']): AdminOrderResponse {
  return {
    id: ID,
    shortCode: 'ABC123',
    status,
    totalCents: 535,
    impressions: 10,
    printer: { id: ID, name: 'Front desk' },
    createdAt: '2026-12-09T15:00:00.000Z',
    isTest: false,
    payment,
    jobs: [],
    history: [],
  };
}

const held = { status: 'AUTHORIZED' as const, amountCents: 535, authorizedAt: '2026-12-09T15:01:00.000Z', settling: false };

describe('availableResolutions (D-113)', () => {
  it('offers the three decisions on NEEDS_ATTENTION with the money on hold', () => {
    expect(availableResolutions(order('NEEDS_ATTENTION', held))).toEqual(['CAPTURE', 'VOID', 'REPRINT']);
  });

  it('never offers a reprint without the money on hold: it would print for free', () => {
    expect(availableResolutions(order('NEEDS_ATTENTION', null))).toEqual(['CAPTURE', 'VOID']);
    expect(availableResolutions(order('NEEDS_ATTENTION', { ...held, status: 'VOIDED' }))).toEqual(['CAPTURE', 'VOID']);
  });

  it('offers charging or releasing a PARTIAL once, and never a reprint', () => {
    expect(availableResolutions(order('PARTIAL', held))).toEqual(['CAPTURE', 'VOID']);
    expect(availableResolutions(order('PARTIAL', { ...held, settling: true }))).toEqual([]);
    expect(availableResolutions(order('PARTIAL', { ...held, status: 'CAPTURED' }))).toEqual([]);
  });

  it.each(['QUEUED', 'PRINTING', 'COMPLETED', 'CANCELLED', 'QUOTED'] as const)('offers nothing on %s', (status) => {
    expect(availableResolutions(order(status, held))).toEqual([]);
  });
});

describe('resolution errors', () => {
  it.each([
    ['INVALID_ORDER_STATE', ERROR_TEXT.orderInvalidState],
    ['NO_AUTHORIZED_PAYMENT', ERROR_TEXT.orderNoMoneyHeld],
    ['ALREADY_SETTLING', ERROR_TEXT.orderAlreadySettling],
    ['ORDER_CHANGED', ERROR_TEXT.orderChanged],
    ['PRINTER_NOT_ACCEPTING_ORDERS', ERROR_TEXT.printerNotAcceptingOrders],
    ['ORDER_NOT_FOUND', ERROR_TEXT.orderNotFound],
    ['NO_ACCOUNT', ERROR_TEXT.noAccount],
    ['INTERNAL_ERROR', ERROR_TEXT.unexpected],
  ] as const)('%s', (code, text) => {
    expect(resolveOrderError(code)).toBe(text);
  });

  it('reloads the order after the conflicts that mean it changed', () => {
    expect(staleOrderAfter('ORDER_CHANGED')).toBe(true);
    expect(staleOrderAfter('ALREADY_SETTLING')).toBe(true);
    expect(staleOrderAfter('PRINTER_NOT_ACCEPTING_ORDERS')).toBe(false);
    expect(staleOrderAfter('NETWORK_ERROR')).toBe(false);
  });

  it('treats a malformed order id like a missing order', () => {
    expect(getOrderError('VALIDATION_FAILED')).toBe(ERROR_TEXT.orderNotFound);
    expect(getOrderError('ORDER_NOT_FOUND')).toBe(ERROR_TEXT.orderNotFound);
    expect(getOrderError('TENANT_NOT_FOUND')).toBe(ERROR_TEXT.shopNotFound);
  });
});

describe('actorLabel', () => {
  it('names who changed the order without showing raw ids', () => {
    expect(actorLabel('user:me', 'me')).toBe('You');
    expect(actorLabel('user:other', 'me')).toBe('Shop staff');
    expect(actorLabel('agent:123', 'me')).toBe('Connector');
    expect(actorLabel('customer-payment', 'me')).toBe('Customer');
    expect(actorLabel('sweep:abandoned', 'me')).toBe('Self Print');
  });
});
