import {
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import type { PrinterQrResponse, PrinterResponse, TestPageResponse } from '@selfprint/api-contract';
import type { z } from 'zod';
import { ZodBody } from '../../../common/http/zod-body.pipe.js';
import type { AdminAccess } from '../application/admin-identity.port.js';
import { ManagePrinters } from '../application/manage-printers.use-case.js';
import { PrintTestPage } from '../application/print-test-page.use-case.js';
import { PrinterQrCodes } from '../application/printer-qr.use-case.js';
import {
  SHOP_SETUP_REPOSITORY,
  type PrinterWriteResult,
  type ShopPrinter,
  type ShopSetupRepository,
} from '../application/shop-setup.repository.port.js';
import { AdminAuthGuard, CurrentAdmin, RequireRole } from './admin-auth.guard.js';
import { presentPrinter, presentQr } from './admin-presenters.js';
import { PriceListBody, PrinterCreateBody, PrinterPatchBody, TestPageBody } from './admin-setup.schemas.js';

/**
 * Printers, their prices and their QR (block 6b: D-117, D-119, D-120). Every member reads and can get the QR to
 * reprint a sticker; only the OWNER changes printers and prices or reissues a QR (D-115).
 * No DELETE: printers have orders. To retire one, `enabled: false`.
 */
@Controller('admin/tenants/:tenantId/printers')
@UseGuards(AdminAuthGuard)
export class AdminPrintersController {
  constructor(
    @Inject(SHOP_SETUP_REPOSITORY) private readonly setup: ShopSetupRepository,
    private readonly printers: ManagePrinters,
    private readonly qr: PrinterQrCodes,
    private readonly testPages: PrintTestPage,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@CurrentAdmin() access: AdminAccess): Promise<PrinterResponse[]> {
    return (await this.setup.listPrinters(access.tenantId)).map(presentPrinter);
  }

  @Get(':printerId')
  @Header('Cache-Control', 'no-store')
  async one(@CurrentAdmin() access: AdminAccess, @Param('printerId', ParseUUIDPipe) printerId: string): Promise<PrinterResponse> {
    return this.found(await this.setup.findPrinter(access.tenantId, printerId));
  }

  /** A new printer starts OFFLINE: its connector's heartbeat brings it ONLINE once it receives config.sync. */
  @Post()
  @RequireRole('OWNER')
  async create(@CurrentAdmin() access: AdminAccess, @Body(new ZodBody(PrinterCreateBody)) body: z.output<typeof PrinterCreateBody>): Promise<PrinterResponse> {
    return this.saved(access, await this.printers.create(access, body));
  }

  @Patch(':printerId')
  @RequireRole('OWNER')
  async update(
    @CurrentAdmin() access: AdminAccess,
    @Param('printerId', ParseUUIDPipe) printerId: string,
    @Body(new ZodBody(PrinterPatchBody)) body: z.output<typeof PrinterPatchBody>,
  ): Promise<PrinterResponse> {
    return this.saved(access, await this.printers.update(access, printerId, body));
  }

  /** Replaces the whole price list and the minimum order (D-120). Orders already quoted keep their price. */
  @Put(':printerId/prices')
  @RequireRole('OWNER')
  async setPrices(
    @CurrentAdmin() access: AdminAccess,
    @Param('printerId', ParseUUIDPipe) printerId: string,
    @Body(new ZodBody(PriceListBody)) body: z.output<typeof PriceListBody>,
  ): Promise<PrinterResponse> {
    if (!(await this.setup.setPrices(access.tenantId, printerId, body))) throw new NotFoundException({ code: 'PRINTER_NOT_FOUND' });
    return this.found(await this.setup.findPrinter(access.tenantId, printerId));
  }

  /** The URL to put in the sticker's QR. The same one every time, until it is reissued (D-119). */
  @Get(':printerId/qr')
  @Header('Cache-Control', 'no-store')
  async currentQr(@CurrentAdmin() access: AdminAccess, @Param('printerId', ParseUUIDPipe) printerId: string): Promise<PrinterQrResponse> {
    const qr = await this.qr.current(access, printerId);
    if (!qr) throw new NotFoundException({ code: 'PRINTER_NOT_FOUND' });
    return presentQr(qr);
  }

  /** A new QR: every sticker printed so far stops working (QR_REVOKED in the checkout, D-042). */
  @Post(':printerId/qr/reissue')
  @RequireRole('OWNER')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async reissueQr(@CurrentAdmin() access: AdminAccess, @Param('printerId', ParseUUIDPipe) printerId: string): Promise<PrinterQrResponse> {
    const result = await this.qr.reissue(access, printerId);
    if (result.ok) return presentQr(result.qr);
    if (result.reason === 'PRINTER_NOT_FOUND') throw new NotFoundException({ code: result.reason });
    throw new ConflictException({ code: result.reason });
  }

  /**
   * A free test page through the printer's connector (D-149). Any member, as a reprint (D-115): it changes no setup.
   * 409: the printer cannot take orders now (disabled, not linked, offline or in error). 422: no price for that paper
   * and color.
   */
  @Post(':printerId/test-page')
  @HttpCode(202)
  async printTestPage(
    @CurrentAdmin() access: AdminAccess,
    @Param('printerId', ParseUUIDPipe) printerId: string,
    @Body(new ZodBody(TestPageBody)) body: z.output<typeof TestPageBody>,
  ): Promise<TestPageResponse> {
    const result = await this.testPages.execute(access, printerId, body);
    if (result.ok) return { orderId: result.orderId, shortCode: result.shortCode };
    if (result.reason === 'PRINTER_NOT_FOUND') throw new NotFoundException({ code: result.reason });
    if (result.reason === 'PRINTER_NOT_ACCEPTING_ORDERS') throw new ConflictException({ code: result.reason });
    throw new UnprocessableEntityException({ code: result.reason });
  }

  /**
   * 404: the printer of the route is not this shop's. 409: it has unfinished jobs on the connector it leaves, or the
   * device it links to is already another printer of the shop (DEVICE_ALREADY_LINKED, D-134).
   * 422: the body names a location or connector that cannot be used (D-117).
   */
  private async saved(access: AdminAccess, result: PrinterWriteResult): Promise<PrinterResponse> {
    if (result.ok) return this.found(await this.setup.findPrinter(access.tenantId, result.printerId));
    if (result.reason === 'PRINTER_NOT_FOUND') throw new NotFoundException({ code: result.reason });
    if (result.reason === 'PRINTER_HAS_OPEN_JOBS' || result.reason === 'DEVICE_ALREADY_LINKED') throw new ConflictException({ code: result.reason });
    throw new UnprocessableEntityException({ code: result.reason });
  }

  private found(printer: ShopPrinter | null): PrinterResponse {
    if (!printer) throw new NotFoundException({ code: 'PRINTER_NOT_FOUND' });
    return presentPrinter(printer);
  }
}
