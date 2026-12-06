import { Catch, HttpStatus, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { DomainError, type DomainErrorCode } from '@selfprint/domain';
import type { Response } from 'express';

/** Business-rule violations become HTTP responses with a stable `code` the frontend can switch on. */
const STATUS_BY_CODE: Record<DomainErrorCode, HttpStatus> = {
  INVALID_MONEY: HttpStatus.UNPROCESSABLE_ENTITY,
  INVALID_BPS: HttpStatus.UNPROCESSABLE_ENTITY,
  INVALID_PRINT_OPTIONS: HttpStatus.UNPROCESSABLE_ENTITY,
  DOCUMENT_TOO_LARGE: HttpStatus.UNPROCESSABLE_ENTITY,
  PRICE_NOT_CONFIGURED: HttpStatus.UNPROCESSABLE_ENTITY,
  UNSUPPORTED_FILE_TYPE: HttpStatus.UNPROCESSABLE_ENTITY,
  FILE_TOO_LARGE: HttpStatus.UNPROCESSABLE_ENTITY,
  // Someone else changed the order/payment first, or the client is out of date.
  INVALID_ORDER_TRANSITION: HttpStatus.CONFLICT,
  INVALID_PAYMENT_TRANSITION: HttpStatus.CONFLICT,
};

@Catch(DomainError)
export class DomainErrorFilter implements ExceptionFilter {
  catch(error: DomainError, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    res.status(STATUS_BY_CODE[error.code]).json({ code: error.code, message: error.message });
  }
}
