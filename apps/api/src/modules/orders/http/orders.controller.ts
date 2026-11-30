import {
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { COLOR_MODES, PAPER_SIZES } from '@selfprint/domain';
import { z } from 'zod';
import { ZodBody } from '../../../common/http/zod-body.pipe.js';
import { CreateOrder } from '../application/create-order.use-case.js';
import { GetOrder } from '../application/get-order.use-case.js';
import type { OrderAccessClaims } from '../application/order-access-token.js';
import type { OrderView } from '../application/order.repository.port.js';
import { QuoteOrder } from '../application/quote-order.use-case.js';
import { OrderAccess, OrderAccessGuard } from './order-access.guard.js';

const PrintOptionsBody = z.strictObject({
  paperSize: z.enum(PAPER_SIZES),
  colorMode: z.enum(COLOR_MODES),
  duplex: z.boolean(),
  // Upper bound is the printer's own limit, checked by the domain (422). This only rejects nonsense.
  copies: z.int().min(1).max(999),
});

/** Public contract of an order for the customer. No fee or internal fields. */
interface OrderResponse {
  id: string;
  shortCode: string;
  status: string;
  printer: { id: string; name: string };
  document: { filename: string; pageCount: number | null } | null;
  options: { paperSize: string; colorMode: string; duplex: boolean; copies: number } | null;
  quote: {
    impressions: number;
    unitPriceCents: number;
    printSubtotalCents: number;
    minimumAdjustmentCents: number;
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
    expiresAt: string;
  } | null;
}

@Controller()
export class OrdersController {
  constructor(
    private readonly createOrder: CreateOrder,
    private readonly getOrder: GetOrder,
    private readonly quoteOrder: QuoteOrder,
  ) {}

  /** Starts an order on the printer of the scanned QR. The access token is returned ONCE. */
  @Post('q/:token/orders')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  async create(@Param('token') qrToken: string) {
    const result = await this.createOrder.execute(qrToken);
    if (!result.ok) {
      if (result.reason === 'PRINTER_NOT_ACCEPTING_ORDERS') throw new ConflictException({ code: result.reason });
      throw new NotFoundException({ code: result.reason });
    }
    return { orderId: result.orderId, shortCode: result.shortCode, accessToken: result.accessToken, status: 'DRAFT' };
  }

  @Get('orders/:id')
  @UseGuards(OrderAccessGuard)
  @Header('Cache-Control', 'no-store')
  async get(@OrderAccess() access: OrderAccessClaims): Promise<OrderResponse> {
    const order = await this.getOrder.execute(access);
    if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND' });
    return toResponse(order);
  }

  /** Sets the print options and returns the frozen price. Can be repeated while not paid (re-quote). */
  @Put('orders/:id/options')
  @UseGuards(OrderAccessGuard)
  @Header('Cache-Control', 'no-store')
  async setOptions(
    @OrderAccess() access: OrderAccessClaims,
    @Body(new ZodBody(PrintOptionsBody)) options: z.infer<typeof PrintOptionsBody>,
  ): Promise<OrderResponse> {
    const result = await this.quoteOrder.execute({ ...access, options });
    if (!result.ok) {
      if (result.reason === 'CONCURRENT_UPDATE') throw new ConflictException({ code: result.reason });
      throw new NotFoundException({ code: result.reason });
    }
    return toResponse(result.order);
  }
}

function toResponse(o: OrderView): OrderResponse {
  return {
    id: o.id,
    shortCode: o.shortCode,
    status: o.status,
    printer: o.printer,
    document: o.document,
    options: o.options,
    quote: o.quote && {
      impressions: o.quote.impressions,
      unitPriceCents: o.quote.unitPrice,
      printSubtotalCents: o.quote.printSubtotal,
      minimumAdjustmentCents: o.quote.minimumAdjustment,
      subtotalCents: o.quote.subtotal,
      taxCents: o.quote.tax,
      totalCents: o.quote.total,
      expiresAt: o.quote.expiresAt.toISOString(),
    },
  };
}
