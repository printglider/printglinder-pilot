import { Inject, Injectable } from '@nestjs/common';
import { newId } from '@selfprint/db';
import { GetCheckoutPrinter } from '../../checkout/application/get-checkout-printer.use-case.js';
import { issueOrderAccessToken } from './order-access-token.js';
import { ORDER_REPOSITORY, type OrderRepository } from './order.repository.port.js';
import { generateShortCode } from './short-code.js';

export type CreateOrderResult =
  | { readonly ok: true; readonly orderId: string; readonly shortCode: string; readonly accessToken: string }
  | {
      readonly ok: false;
      readonly reason: 'QR_INVALID' | 'QR_REVOKED' | 'PRINTER_UNAVAILABLE' | 'PRINTER_NOT_ACCEPTING_ORDERS';
    };

const MAX_SHORT_CODE_ATTEMPTS = 5;

/** Use case: the customer taps "Print here" on the printer page. Creates an empty DRAFT order. */
@Injectable()
export class CreateOrder {
  constructor(
    private readonly checkoutPrinter: GetCheckoutPrinter,
    @Inject(ORDER_REPOSITORY) private readonly orders: OrderRepository,
  ) {}

  async execute(qrToken: string): Promise<CreateOrderResult> {
    // Same checks as the printer page: a forged, revoked or disabled QR cannot create orders.
    const printer = await this.checkoutPrinter.execute(qrToken);
    if (!printer.ok) return printer;
    if (!printer.printer.acceptingOrders) return { ok: false, reason: 'PRINTER_NOT_ACCEPTING_ORDERS' };

    const { tenantId, printerId } = printer.printer;
    // The id is generated here (not by the DB) because the access token must contain it.
    const orderId = newId();
    const { token, hash } = issueOrderAccessToken({ orderId, tenantId });

    for (let attempt = 1; attempt <= MAX_SHORT_CODE_ATTEMPTS; attempt++) {
      const shortCode = generateShortCode();
      const created = await this.orders.create({ id: orderId, tenantId, printerId, shortCode, accessTokenHash: hash });
      if (created.ok) return { ok: true, orderId, shortCode, accessToken: token };
      // Rare collision with another order of the same shop: try another code.
    }
    throw new Error(`Could not allocate a unique short code after ${MAX_SHORT_CODE_ATTEMPTS} attempts`);
  }
}
