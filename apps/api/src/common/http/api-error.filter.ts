import { Catch, HttpException, HttpStatus, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { ApiError } from '@selfprint/api-contract';
import type { Response } from 'express';

/**
 * Every error leaves the API as an ApiError of @selfprint/api-contract: `{ code, message?, issues?, declineCode? }`
 * (D-123). Business-rule errors go through DomainErrorFilter; this one takes everything else:
 * - an HttpException with a `code` (our guards and controllers): its code and the fields of the contract;
 * - one without a code (Nest's own: a malformed UUID in the path, an unknown route), or a client error of Express's
 *   body parser (malformed JSON, body too large): a code from its status, so the frontend can always switch on `code`;
 * - anything else is a bug: 500 INTERNAL_ERROR, logged here and never described to the caller.
 */
const CODE_BY_STATUS: Partial<Record<number, string>> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_FAILED',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'PAYLOAD_TOO_LARGE',
};

@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('ApiErrorFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      res.status(status).json(toApiError(exception.getResponse(), status));
      return;
    }
    const client = clientError(exception);
    if (client) {
      res.status(client.status).json(toApiError({ message: client.message }, client.status));
      return;
    }
    this.log.error(exception instanceof Error ? (exception.stack ?? exception.message) : String(exception));
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ code: 'INTERNAL_ERROR' } satisfies ApiError);
  }
}

export function toApiError(response: string | object, status: number): ApiError {
  const body = typeof response === 'object' ? (response as Record<string, unknown>) : { message: response };
  const code = typeof body['code'] === 'string' ? body['code'] : (CODE_BY_STATUS[status] ?? `HTTP_${status}`);
  const error: ApiError = { code };
  // Only the fields of the contract: Nest's own `statusCode` and `error` repeat the HTTP status.
  if (typeof body['message'] === 'string') error.message = body['message'];
  if (Array.isArray(body['issues'])) error.issues = body['issues'] as NonNullable<ApiError['issues']>;
  if (typeof body['declineCode'] === 'string') error.declineCode = body['declineCode'];
  return error;
}

/**
 * Errors of Express's body parser (http-errors): malformed JSON is a 400, a body too large a 413. They mark what may
 * be told to the client with `expose` (true below 500). Nest's default filter answered them the same way.
 */
function clientError(exception: unknown): { status: number; message: string } | null {
  if (typeof exception !== 'object' || exception === null) return null;
  const { statusCode, expose, message } = exception as { statusCode?: unknown; expose?: unknown; message?: unknown };
  if (typeof statusCode !== 'number' || statusCode < 400 || statusCode >= 500 || expose !== true) return null;
  return { status: statusCode, message: typeof message === 'string' ? message : 'Bad request' };
}
