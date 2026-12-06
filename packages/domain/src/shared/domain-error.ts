/**
 * Every rule violation in the domain throws a DomainError with a stable `code`.
 * The API layer maps codes to HTTP responses; the message is for logs, not for users.
 */
export type DomainErrorCode =
  | 'INVALID_MONEY'
  | 'INVALID_BPS'
  | 'INVALID_ORDER_TRANSITION'
  | 'INVALID_PAYMENT_TRANSITION'
  | 'INVALID_PRINT_OPTIONS'
  | 'DOCUMENT_TOO_LARGE'
  | 'PRICE_NOT_CONFIGURED'
  | 'UNSUPPORTED_FILE_TYPE'
  | 'FILE_TOO_LARGE';

export class DomainError extends Error {
  // Declared as a field (not `constructor(readonly code)`): parameter properties are not
  // erasable syntax, and Node runs this package by stripping types (see D-046).
  readonly code: DomainErrorCode;

  constructor(code: DomainErrorCode, message: string) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}
