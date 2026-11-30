import {
  createParamDecorator,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthorizeOrderAccess } from '../application/get-order.use-case.js';
import type { OrderAccessClaims } from '../application/order-access-token.js';

type RequestWithOrder = Request & { orderAccess?: OrderAccessClaims };

/**
 * Protects /orders/:id/** for customers (no accounts). Expects `Authorization: Bearer <order token>`.
 * Wrong token and unknown order give the same 404, so nobody can probe which order ids exist.
 */
@Injectable()
export class OrderAccessGuard implements CanActivate {
  constructor(private readonly authorize: AuthorizeOrderAccess) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestWithOrder>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException({ code: 'ORDER_TOKEN_REQUIRED' });

    const orderId = req.params['id'];
    const claims = typeof orderId === 'string' ? await this.authorize.execute(header.slice(7), orderId) : null;
    if (!claims) throw new NotFoundException({ code: 'ORDER_NOT_FOUND' });

    req.orderAccess = claims;
    return true;
  }
}

/** Controller parameter with the claims the guard verified: `@OrderAccess() access: OrderAccessClaims`. */
export const OrderAccess = createParamDecorator((_: unknown, ctx: ExecutionContext): OrderAccessClaims => {
  const claims = ctx.switchToHttp().getRequest<RequestWithOrder>().orderAccess;
  if (!claims) throw new Error('OrderAccess used on a route without OrderAccessGuard');
  return claims;
});
