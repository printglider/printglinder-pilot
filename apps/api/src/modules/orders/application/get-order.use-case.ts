import { Inject, Injectable } from '@nestjs/common';
import { ORDER_REPOSITORY, type OrderRepository, type OrderView } from './order.repository.port.js';
import { matchesOrderAccessHash, parseOrderAccessToken, type OrderAccessClaims } from './order-access-token.js';

/** Use case: who is asking for this order? Turns a presented token into trusted claims, or null. */
@Injectable()
export class AuthorizeOrderAccess {
  constructor(@Inject(ORDER_REPOSITORY) private readonly orders: OrderRepository) {}

  async execute(token: string, orderId: string): Promise<OrderAccessClaims | null> {
    const claims = parseOrderAccessToken(token);
    // The token must be for the order in the URL; ids inside are untrusted until the hash matches.
    if (!claims || claims.orderId !== orderId) return null;
    const storedHash = await this.orders.findAccessHash(claims.tenantId, claims.orderId);
    return storedHash && matchesOrderAccessHash(token, storedHash) ? claims : null;
  }
}

@Injectable()
export class GetOrder {
  constructor(@Inject(ORDER_REPOSITORY) private readonly orders: OrderRepository) {}

  execute(claims: OrderAccessClaims): Promise<OrderView | null> {
    return this.orders.findView(claims.tenantId, claims.orderId);
  }
}
