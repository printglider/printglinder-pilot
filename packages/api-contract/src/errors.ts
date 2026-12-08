import { z } from 'zod';

/**
 * Errors are part of the contract (D-123). Every error body has one shape, and the interface decides what to show
 * by `code`, never by `message` (AGENTS.md §6). Each route lists the codes it may send per status (routes.ts).
 */

export const ValidationIssue = z.strictObject({
  path: z.string().describe('Dotted path of the field, e.g. "prices.0.perImpressionCents". Empty: the whole body.'),
  message: z.string(),
});

const errorFields = {
  message: z.string().optional().describe('For developers and logs. Never shown to the user: decide by `code`.'),
  issues: z.array(ValidationIssue).optional().describe('Only with VALIDATION_FAILED from a request body: what to fix.'),
  declineCode: z
    .string()
    .optional()
    .describe('Only with PAYMENT_DECLINED: why the provider said no, e.g. CARD_DECLINED or INSUFFICIENT_FUNDS.'),
};

export const ApiError = z.strictObject({ code: z.string(), ...errorFields }).meta({
  id: 'ApiError',
  description: 'Every error response. Each route narrows `code` to the codes it may send for that status.',
});
export type ApiError = z.output<typeof ApiError>;

/** The error body of one status of one route: the same shape as ApiError, with only that route's codes. */
export function apiError(codes: readonly [string, ...string[]]) {
  return z.strictObject({ code: z.enum(codes), ...errorFields });
}

/**
 * Codes outside each route's own list (D-123), with their status. The frontend needs a default case for them:
 * - NOT_FOUND (404): the route itself does not exist;
 * - VALIDATION_FAILED (400): the body is not valid JSON. Answered before any route runs, so on any route;
 * - PAYLOAD_TOO_LARGE (413): the body is too big. The API only takes small JSON bodies; files go to S3 (D-081);
 * - INTERNAL_ERROR (500): a bug or an outage, on any route. Show a generic message and let the person retry.
 */
export const GENERIC_ERROR_CODES = { NOT_FOUND: 404, VALIDATION_FAILED: 400, PAYLOAD_TOO_LARGE: 413, INTERNAL_ERROR: 500 } as const;

/** Statuses a route may declare for its errors (D-067): format, credentials, role, not found, state, rule, provider. */
export const ERROR_STATUSES = [400, 401, 403, 404, 409, 422, 503] as const;
export type ErrorStatus = (typeof ERROR_STATUSES)[number];
