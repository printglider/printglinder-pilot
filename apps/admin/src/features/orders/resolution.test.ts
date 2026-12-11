import type { AdminOrderResponse } from '@selfprint/api-contract';
import { describe, expect, it } from 'vitest';
import { ERROR_TEXT } from '@/lib/api/error-messages';
import {
  actorLabel,
  availableResolutions,
  decisionText,
  getOrderError,
  jobErrorCode,
  jobErrorText,
  latestJob,
  orderProblem,
  resolveOrderError,
  staleOrderAfter,
} from './resolution';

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
    expect(actorLabel('sweep:abandoned', 'me')).toBe('PrintGlider');
  });
});

const job = (attempt: number, state: AdminOrderResponse['jobs'][number]['state'], done: number | null, errorCode: string | null = null) => ({
  attempt,
  state,
  expectedImpressions: 40,
  impressionsCompleted: done,
  errorCode,
  dispatchedAt: '2026-12-09T15:02:00.000Z',
});

describe('what went wrong, in plain words', () => {
  it('takes the latest attempt, whatever the order of the list', () => {
    expect(latestJob({ jobs: [job(2, 'FAILED', 3), job(1, 'DONE', 40)] })?.attempt).toBe(2);
    expect(latestJob({ jobs: [] })).toBeNull();
  });

  it('says how many sides came out of a partly printed order, and why it stopped', () => {
    const partial = { ...order('PARTIAL', held), jobs: [job(1, 'FAILED', 30, 'media-jam')] };
    expect(orderProblem(partial)).toBe('Only 30 of 40 sides came out on Front desk. The printer says: paper jam.');
    expect(orderProblem({ ...partial, jobs: [job(1, 'FAILED', null)] })).toBe('Only part of it came out on Front desk.');
  });

  it('tells a failed print from one the printer could not confirm, or one that never reached it', () => {
    const base = order('NEEDS_ATTENTION', held);
    expect(orderProblem({ ...base, jobs: [job(1, 'FAILED', 0, 'media-empty-error')] })).toBe(
      'Printing stopped on Front desk before the end. The printer says: out of paper.',
    );
    expect(orderProblem({ ...base, jobs: [job(1, 'UNKNOWN', null, 'connection-lost')] })).toBe(
      "Front desk couldn't confirm that it printed. The connector lost the connection to the printer.",
    );
    expect(orderProblem({ ...base, jobs: [job(1, 'REJECTED', null, 'DEVICE_MISMATCH')] })).toBe("Front desk didn't print it. Another printer answered at its address.");
    expect(orderProblem(base)).toBe('It never reached Front desk.');
  });

  it("names a printer's own code as a code when it isn't a common one, and never repeats other text (D-156)", () => {
    expect(jobErrorText('AGENT_REVOKED')).toBe('Its connector was revoked before it finished.');
    expect(jobErrorText('job-hold-until-specified')).toBe("The printer sends a code PrintGlider doesn't recognize: job-hold-until-specified.");
    expect(jobErrorText('toString')).toBe("The printer sends a code PrintGlider doesn't recognize: toString.");
    expect(jobErrorText('Printer locked: call 555-0199')).toBe("The printer sends something PrintGlider can't read.");
  });

  it("shows the code under the words only when they don't name it and it looks like a code", () => {
    expect(jobErrorCode('PRINTER_OFFLINE')).toBe('PRINTER_OFFLINE');
    expect(jobErrorCode('media-jam')).toBe('media-jam');
    expect(jobErrorCode('job-hold-until-specified')).toBeNull();
    expect(jobErrorCode('Printer locked: call 555-0199')).toBeNull();
  });
});

describe('decisionText (D-113)', () => {
  const needs = { ...order('NEEDS_ATTENTION', held), jobs: [job(1, 'FAILED', 0)] };

  it('says the amount and that charging or releasing cannot be undone', () => {
    expect(decisionText('CAPTURE', needs)).toEqual({
      label: 'Charge $5.35',
      question: "Charge $5.35 to the customer's card? You can't undo this.",
      confirm: 'Charge $5.35',
      done: 'Charged $5.35 for ABC123.',
    });
    expect(decisionText('VOID', needs)).toEqual({
      label: 'Release the money',
      question: "Release $5.35? The customer pays nothing. You can't undo this.",
      confirm: 'Release $5.35',
      done: 'Released $5.35 for ABC123. The customer paid nothing.',
    });
    expect(decisionText('REPRINT', needs)).toMatchObject({
      question: 'Send ABC123 to Front desk again? The money stays on hold until it prints.',
      done: 'ABC123 is back in the queue for Front desk.',
    });
  });

  it('warns how much came out before charging the full amount of a partly printed order', () => {
    const partial = { ...order('PARTIAL', held), jobs: [job(1, 'FAILED', 30)] };
    expect(decisionText('CAPTURE', partial).question).toBe("Charge the full $5.35? Only 30 of 40 sides came out. You can't undo this.");
  });

  it('without money on hold, charging marks it as printed and releasing cancels it', () => {
    const notHeld = order('NEEDS_ATTENTION', null);
    expect(decisionText('CAPTURE', notHeld)).toMatchObject({ label: 'Mark as printed', question: 'Mark ABC123 as printed? No money is on hold, so nobody is charged.' });
    expect(decisionText('VOID', notHeld)).toMatchObject({ label: 'Cancel the order', done: 'ABC123 is canceled.' });
  });
});
