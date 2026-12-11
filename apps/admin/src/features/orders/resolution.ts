import type { AdminOrderResponse, ResolutionAction } from '@selfprint/api-contract';
import type { ApiErrorCode } from '@/lib/api/client';
import { commonErrorMessage, ERROR_TEXT, type ErrorText } from '@/lib/api/error-messages';
import { formatCents } from '@/lib/format';
import { printableCode, printerSays } from '@/lib/ipp-reasons';

/**
 * Which decisions the screen offers for an order (D-113). The API decides for real; this only avoids buttons that
 * would answer 409:
 *
 * | Order           | money on hold           | CAPTURE | VOID | REPRINT |
 * |-----------------|-------------------------|---------|------|---------|
 * | NEEDS_ATTENTION | yes                     | yes     | yes  | yes     |
 * | NEEDS_ATTENTION | no                      | yes     | yes  | no (NO_AUTHORIZED_PAYMENT) |
 * | PARTIAL         | yes, nothing on its way | yes     | yes  | no (final state) |
 * | PARTIAL         | no, or already settling | no      | no   | no      |
 * | anything else   |                         | no      | no   | no      |
 */
export function availableResolutions(order: AdminOrderResponse): ResolutionAction[] {
  const held = order.payment?.status === 'AUTHORIZED';
  if (order.status === 'NEEDS_ATTENTION') return held ? ['CAPTURE', 'VOID', 'REPRINT'] : ['CAPTURE', 'VOID'];
  if (order.status === 'PARTIAL' && held && !order.payment?.settling) return ['CAPTURE', 'VOID'];
  return [];
}

/** The money is still on the customer's card: the decision moves it. */
export function moneyHeld(order: AdminOrderResponse): boolean {
  return order.payment?.status === 'AUTHORIZED';
}

type Job = AdminOrderResponse['jobs'][number];

/** The last time the order went to the printer: what the decision is about. Null if it never went. */
export function latestJob(order: Pick<AdminOrderResponse, 'jobs'>): Job | null {
  return order.jobs.reduce<Job | null>((latest, job) => (latest === null || job.attempt > latest.attempt ? job : latest), null);
}

/**
 * Codes the connector and the API set on a job themselves (PROTOCOL.md: job.rejected reasons, connection-lost;
 * D-118: AGENT_REVOKED), in plain words. Any other code is the printer's own IPP job-state-reason.
 */
const JOB_ERROR_TEXT: Readonly<Record<string, string>> = {
  'connection-lost': 'The connector lost the connection to the printer.',
  AGENT_LOST_JOB: 'The connector lost track of it.',
  AGENT_REVOKED: 'Its connector was revoked before it finished.',
  PRINTER_UNKNOWN: "The connector doesn't know this printer.",
  PRINTER_DISABLED: 'The printer was off.',
  PRINTER_OFFLINE: 'The printer was offline.',
  UNSUPPORTED_OPTIONS: "The printer can't print those options.",
  DOWNLOAD_FAILED: "The connector couldn't download the file.",
  CHECKSUM_MISMATCH: 'The file arrived damaged.',
  DOCUMENT_EXPIRED: 'The file expired before it printed.',
  CANCELLED: 'It was canceled.',
  DEVICE_MISMATCH: 'Another printer answered at its address.',
};

export function jobErrorText(code: string): string {
  return Object.hasOwn(JOB_ERROR_TEXT, code) ? (JOB_ERROR_TEXT[code] ?? printerSays([code])) : printerSays([code]);
}

/**
 * The code shown under the words on the order page, for whoever services the printer (D-155). Null when the words
 * already name it, or when it doesn't look like a code (D-156).
 */
export function jobErrorCode(code: string): string | null {
  const printable = printableCode(code);
  return printable !== null && !jobErrorText(code).includes(printable) ? printable : null;
}

/** What went wrong with an order that waits for a decision, in one or two sentences. */
export function orderProblem(order: Pick<AdminOrderResponse, 'status' | 'printer' | 'jobs'>): string {
  const printer = order.printer.name;
  const job = latestJob(order);
  const why = job?.errorCode ? ` ${jobErrorText(job.errorCode)}` : '';
  if (order.status === 'PARTIAL') {
    const done = job?.impressionsCompleted;
    const what = job && done !== null && done !== undefined ? `Only ${done} of ${job.expectedImpressions} sides came out` : 'Only part of it came out';
    return `${what} on ${printer}.${why}`;
  }
  if (!job) return `It never reached ${printer}.`;
  switch (job.state) {
    case 'REJECTED':
      return `${printer} didn't print it.${why}`;
    case 'FAILED':
      return `Printing stopped on ${printer} before the end.${why}`;
    default:
      return `${printer} couldn't confirm that it printed.${why}`;
  }
}

/** The words of one decision: its button, the question that confirms it, and the toast once it is done. */
export interface DecisionText {
  readonly label: string;
  readonly question: string;
  readonly confirm: string;
  readonly done: string;
}

/**
 * Charge, release or print again (D-113). With money on hold, the words say how much moves and that it can't be
 * undone; without it, charging only marks the order as printed and releasing cancels it.
 */
export function decisionText(action: ResolutionAction, order: Pick<AdminOrderResponse, 'shortCode' | 'status' | 'printer' | 'payment' | 'jobs'>): DecisionText {
  const code = order.shortCode;
  const printer = order.printer.name;
  const held = order.payment?.status === 'AUTHORIZED';
  const amount = order.payment ? formatCents(order.payment.amountCents) : '';
  switch (action) {
    case 'REPRINT':
      return {
        label: 'Print it again',
        question: `Send ${code} to ${printer} again? The money stays on hold until it prints.`,
        confirm: 'Print it again',
        done: `${code} is back in the queue for ${printer}.`,
      };
    case 'CAPTURE': {
      if (!held) {
        return {
          label: 'Mark as printed',
          question: `Mark ${code} as printed? No money is on hold, so nobody is charged.`,
          confirm: 'Mark as printed',
          done: `${code} is marked as printed.`,
        };
      }
      const job = latestJob(order);
      const partly =
        order.status !== 'PARTIAL'
          ? null
          : job && job.impressionsCompleted !== null
            ? `Only ${job.impressionsCompleted} of ${job.expectedImpressions} sides came out.`
            : 'Only part of it came out.';
      return {
        label: `Charge ${amount}`,
        question: partly ? `Charge the full ${amount}? ${partly} You can't undo this.` : `Charge ${amount} to the customer's card? You can't undo this.`,
        confirm: `Charge ${amount}`,
        done: `Charged ${amount} for ${code}.`,
      };
    }
    case 'VOID':
      return held
        ? {
            label: 'Release the money',
            question: `Release ${amount}? The customer pays nothing. You can't undo this.`,
            confirm: `Release ${amount}`,
            done: `Released ${amount} for ${code}. The customer paid nothing.`,
          }
        : {
            label: 'Cancel the order',
            question: `Cancel ${code}? No money is on hold, so nobody is charged.`,
            confirm: 'Cancel the order',
            done: `${code} is canceled.`,
          };
  }
}

/** After these, the order the screen shows is out of date: reload it. */
export function staleOrderAfter(code: string): boolean {
  return ['INVALID_ORDER_STATE', 'NO_AUTHORIZED_PAYMENT', 'ALREADY_SETTLING', 'ORDER_CHANGED'].includes(code);
}

export function resolveOrderError(code: ApiErrorCode<'resolveOrder'>): ErrorText {
  switch (code) {
    case 'ORDER_NOT_FOUND':
      return ERROR_TEXT.orderNotFound;
    case 'INVALID_ORDER_STATE':
      return ERROR_TEXT.orderInvalidState;
    case 'NO_AUTHORIZED_PAYMENT':
      return ERROR_TEXT.orderNoMoneyHeld;
    case 'ALREADY_SETTLING':
      return ERROR_TEXT.orderAlreadySettling;
    case 'ORDER_CHANGED':
      return ERROR_TEXT.orderChanged;
    case 'PRINTER_NOT_ACCEPTING_ORDERS':
      return ERROR_TEXT.printerNotAcceptingOrders;
    default:
      return commonErrorMessage(code);
  }
}

export function getOrderError(code: ApiErrorCode<'getAdminOrder'>): ErrorText {
  switch (code) {
    case 'ORDER_NOT_FOUND':
    case 'VALIDATION_FAILED': // a malformed id in the address bar: there is no such order
      return ERROR_TEXT.orderNotFound;
    default:
      return commonErrorMessage(code);
  }
}

/** Who changed the order, as the history says it (`user:<id>`, `agent:<id>`, `customer-payment`…). */
export function actorLabel(actor: string, myUserId: string): string {
  if (actor === `user:${myUserId}`) return 'You';
  if (actor.startsWith('user:')) return 'Shop staff';
  if (actor.startsWith('agent:')) return 'Connector';
  if (actor.startsWith('customer')) return 'Customer';
  return 'PrintGlider';
}
