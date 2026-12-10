import type { RouteId } from '@selfprint/api-contract';
import { isApiRequestError, type ApiErrorCode } from './client';

/**
 * From an error `code` to the text the person reads (D-136). Never from `message`: it is for developers.
 * Each screen maps its route's codes with a `switch` over `ApiErrorCode<'route'>` and falls back to
 * `commonErrorMessage` for the codes any admin route may answer (login, shop, role, generic, client).
 * The texts live here, in one table, because several routes share them.
 */
export const ERROR_TEXT = {
  unexpected: 'Something went wrong. Try again in a moment.',
  network: "Can't reach Self Print. Check the internet connection and try again.",
  sessionExpired: 'Your session has ended. Sign in again.',
  noAccount: "This login has no Self Print account. Ask your shop's owner to invite you.",
  shopNotFound: "This shop doesn't exist or you don't have access to it.",
  ownerOnly: "Only the shop's owner can do this.",
  validation: "Some fields aren't valid. Check them and try again.",
  orderNotFound: "This order doesn't exist in this shop.",
  orderInvalidState: 'This order no longer needs a decision. It has been reloaded with its current state.',
  orderNoMoneyHeld: "There is no card hold left on this order, so it can't be charged or reprinted.",
  orderAlreadySettling: 'A charge or a release is already on its way for this order.',
  orderChanged: 'The order changed while you were deciding. It has been reloaded: check it and decide again.',
  printerNotAcceptingOrders:
    "The printer can't take jobs right now: it's offline, disabled or not linked. Fix it and try again, or choose another decision.",
  locationNotFound: "This location doesn't exist in this shop.",
  chosenLocationNotFound: "The chosen location doesn't exist anymore. Reload and choose another.",
  printerNotFound: "This printer doesn't exist in this shop.",
  printerHasOpenJobs: 'The printer has unfinished jobs. Wait until they finish, or resolve their orders first.',
  deviceAlreadyLinked: 'That device is already linked to another printer of this shop. Unlink it there first.',
  chosenAgentNotFound: "The chosen connector doesn't exist anymore. Reload and try again.",
  chosenAgentRevoked: 'The chosen connector was revoked. Use another one.',
  agentInOtherLocation: "The connector and the printer are in different locations. Move the printer to the connector's location first.",
  qrVersionExhausted: "This printer can't get any more new QR codes. Add a new printer instead.",
  agentNotFound: "This connector doesn't exist in this shop.",
  agentRevokedNoCode: "This connector was revoked, so it can't get a new code. Add a new connector instead.",
  agentRevoked: 'This connector was revoked.',
  agentOffline: "The connector is offline: the shop's PC is off or has no internet. Turn it on and try again.",
  discoveryNotFound: "This connector hasn't searched for printers yet.",
  testPagePrinterNotReady: "The printer can't print right now: it's offline, disabled or not linked. Fix it and try again.",
  testPageNoPrice: 'This printer has no price for that paper and color. Set one in Prices first.',
} as const;

export type ErrorText = (typeof ERROR_TEXT)[keyof typeof ERROR_TEXT];

export type DescribeError<R extends RouteId> = (code: ApiErrorCode<R>) => ErrorText;

export function commonErrorMessage(code: string): ErrorText {
  switch (code) {
    case 'ADMIN_TOKEN_REQUIRED':
    case 'ADMIN_TOKEN_INVALID':
      return ERROR_TEXT.sessionExpired;
    case 'NO_ACCOUNT':
      return ERROR_TEXT.noAccount;
    case 'TENANT_NOT_FOUND':
      return ERROR_TEXT.shopNotFound;
    case 'OWNER_ONLY':
      return ERROR_TEXT.ownerOnly;
    case 'VALIDATION_FAILED':
      return ERROR_TEXT.validation;
    case 'NETWORK_ERROR':
      return ERROR_TEXT.network;
    case 'NOT_FOUND':
    case 'PAYLOAD_TOO_LARGE':
    case 'INTERNAL_ERROR':
    case 'UNEXPECTED_RESPONSE':
    default:
      return ERROR_TEXT.unexpected;
  }
}

/** The text for any thrown value: an API error by its route's mapping, anything else as unexpected. */
export function errorText<C extends string>(error: unknown, describe?: (code: C) => ErrorText): ErrorText {
  if (!isApiRequestError(error)) return ERROR_TEXT.unexpected;
  // The mapping is written for the route that threw it; a code it doesn't list falls to its default case.
  return describe ? describe(error.code as C) : commonErrorMessage(error.code);
}
