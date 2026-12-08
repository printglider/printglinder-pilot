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
import { DocumentUploadBody, PrintOptionsBody, type CreateOrderResponse, type DocumentUploadResponse, type OrderResponse } from '@selfprint/api-contract';
import type { z } from 'zod';
import { ZodBody } from '../../../common/http/zod-body.pipe.js';
import { CreateOrder } from '../application/create-order.use-case.js';
import { GetOrder } from '../application/get-order.use-case.js';
import type { OrderAccessClaims } from '../application/order-access-token.js';
import { QuoteOrder } from '../application/quote-order.use-case.js';
import { CompleteDocumentUpload, RequestDocumentUpload } from '../application/document-upload.use-cases.js';
import { OrderPresenter } from './order-presenter.js';
import { OrderAccess, OrderAccessGuard } from './order-access.guard.js';

@Controller()
export class OrdersController {
  constructor(
    private readonly createOrder: CreateOrder,
    private readonly getOrder: GetOrder,
    private readonly quoteOrder: QuoteOrder,
    private readonly requestUpload: RequestDocumentUpload,
    private readonly completeUpload: CompleteDocumentUpload,
    private readonly presenter: OrderPresenter,
  ) {}

  /** Starts an order on the printer of the scanned QR. The access token is returned ONCE. */
  @Post('q/:token/orders')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  async create(@Param('token') qrToken: string): Promise<CreateOrderResponse> {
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
    return this.presenter.present(access.tenantId, order);
  }

  /** Step 4 of docs/flujo.md: get a presigned form to upload the file directly to S3. Repeatable while DRAFT. */
  @Post('orders/:id/document')
  @HttpCode(201)
  @UseGuards(OrderAccessGuard)
  @Header('Cache-Control', 'no-store')
  async requestDocumentUpload(
    @OrderAccess() access: OrderAccessClaims,
    @Body(new ZodBody(DocumentUploadBody)) body: z.output<typeof DocumentUploadBody>,
  ): Promise<DocumentUploadResponse> {
    const result = await this.requestUpload.execute({ ...access, ...body });
    if (!result.ok) {
      if (result.reason === 'CONCURRENT_UPDATE') throw new ConflictException({ code: result.reason });
      throw new NotFoundException({ code: result.reason });
    }
    const { url, fields, expiresAt } = result.upload;
    return { url, fields: { ...fields }, expiresAt: expiresAt.toISOString(), maxBytes: result.maxBytes };
  }

  /** Step 6: the upload to S3 finished. Starts processing; poll GET /orders/:id until READY or REJECTED. */
  @Post('orders/:id/document/complete')
  @HttpCode(202)
  @UseGuards(OrderAccessGuard)
  @Header('Cache-Control', 'no-store')
  async completeDocumentUpload(@OrderAccess() access: OrderAccessClaims): Promise<OrderResponse> {
    const result = await this.completeUpload.execute(access);
    if (!result.ok) {
      if (result.reason === 'ORDER_NOT_FOUND') throw new NotFoundException({ code: result.reason });
      throw new ConflictException({ code: result.reason });
    }
    const order = await this.getOrder.execute(access);
    if (!order) throw new NotFoundException({ code: 'ORDER_NOT_FOUND' });
    return this.presenter.present(access.tenantId, order);
  }

  /** Sets the print options and returns the frozen price. Can be repeated while not paid (re-quote). */
  @Put('orders/:id/options')
  @UseGuards(OrderAccessGuard)
  @Header('Cache-Control', 'no-store')
  async setOptions(
    @OrderAccess() access: OrderAccessClaims,
    @Body(new ZodBody(PrintOptionsBody)) options: z.output<typeof PrintOptionsBody>,
  ): Promise<OrderResponse> {
    const result = await this.quoteOrder.execute({ ...access, options });
    if (!result.ok) {
      if (result.reason === 'CONCURRENT_UPDATE') throw new ConflictException({ code: result.reason });
      throw new NotFoundException({ code: result.reason });
    }
    return this.presenter.present(access.tenantId, result.order);
  }
}

