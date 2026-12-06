import type { DocumentRejectReason } from '@selfprint/domain';

/**
 * The file itself is the problem: reject it for good, do not retry (D-084).
 * Any other error (S3 down, a bug, a timeout) is retried up to MAX_ATTEMPTS.
 */
export class Rejection extends Error {
  // A field, not `constructor(readonly reason)`: this file runs with type stripping (D-046).
  readonly reason: DocumentRejectReason;

  constructor(reason: DocumentRejectReason, message: string) {
    super(message);
    this.name = 'Rejection';
    this.reason = reason;
  }
}
