import { Body, Controller, Get, Header, Inject, NotFoundException, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import type { z } from 'zod';
import { ZodBody } from '../../../common/http/zod-body.pipe.js';
import type { AdminAccess } from '../application/admin-identity.port.js';
import { SHOP_SETUP_REPOSITORY, type ShopLocation, type ShopProfile, type ShopSetupRepository } from '../application/shop-setup.repository.port.js';
import { AdminAuthGuard, CurrentAdmin, RequireRole } from './admin-auth.guard.js';
import { LocationCreateBody, LocationPatchBody, ShopPatchBody } from './admin-setup.schemas.js';

/**
 * The shop and its locations (block 6b, D-116). Every member reads; only the OWNER changes (D-115).
 * Creating a shop is not here: the platform does it (admin.md, Pendientes). Nothing is deleted from the admin.
 */
@Controller('admin/tenants/:tenantId')
@UseGuards(AdminAuthGuard)
export class AdminShopController {
  constructor(@Inject(SHOP_SETUP_REPOSITORY) private readonly setup: ShopSetupRepository) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  shop(@CurrentAdmin() access: AdminAccess): Promise<ShopProfile> {
    return this.setup.getShop(access.tenantId);
  }

  /** Name and notification email. Plan, commission and status belong to the platform. */
  @Patch()
  @RequireRole('OWNER')
  updateShop(@CurrentAdmin() access: AdminAccess, @Body(new ZodBody(ShopPatchBody)) body: z.infer<typeof ShopPatchBody>): Promise<ShopProfile> {
    return this.setup.updateShop(access.tenantId, body);
  }

  @Get('locations')
  @Header('Cache-Control', 'no-store')
  locations(@CurrentAdmin() access: AdminAccess): Promise<ShopLocation[]> {
    return this.setup.listLocations(access.tenantId);
  }

  @Post('locations')
  @RequireRole('OWNER')
  createLocation(
    @CurrentAdmin() access: AdminAccess,
    @Body(new ZodBody(LocationCreateBody)) body: z.infer<typeof LocationCreateBody>,
  ): Promise<ShopLocation> {
    return this.setup.createLocation(access.tenantId, body);
  }

  @Patch('locations/:locationId')
  @RequireRole('OWNER')
  async updateLocation(
    @CurrentAdmin() access: AdminAccess,
    @Param('locationId', ParseUUIDPipe) locationId: string,
    @Body(new ZodBody(LocationPatchBody)) body: z.infer<typeof LocationPatchBody>,
  ): Promise<ShopLocation> {
    const location = await this.setup.updateLocation(access.tenantId, locationId, body);
    if (!location) throw new NotFoundException({ code: 'LOCATION_NOT_FOUND' });
    return location;
  }
}
