import {
  createParamDecorator,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  SetMetadata,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ADMIN_IDENTITY, type AdminAccess, type AdminIdentityVerifier, type AdminRole } from '../application/admin-identity.port.js';
import { ADMIN_REPOSITORY, type AdminRepository, type AdminUser } from '../application/admin.repository.port.js';

type AdminRequest = Request & { adminUser?: AdminUser; adminAccess?: AdminAccess };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REQUIRED_ROLE = 'admin:required-role';

/**
 * Only the shop's OWNER may call this route (D-115). STAFF get 403 OWNER_ONLY.
 * Only valid on routes under /admin/tenants/:tenantId, where the guard knows the caller's role.
 * STAFF is the lowest role, so "OWNER" is the only role worth requiring today.
 */
export const RequireRole = (role: Extract<AdminRole, 'OWNER'>) => SetMetadata(REQUIRED_ROLE, role);

/**
 * Protects /admin/** (D-112). `Authorization: Bearer <login token>`:
 * 1. the login provider says who the person is (401 if the token is missing or not valid);
 * 2. that person must exist in `users` (403 NO_ACCOUNT: logged in at the provider, never invited here);
 * 3. on /admin/tenants/:tenantId/**, they must be a member of that shop. Otherwise 404, the same answer as a
 *    shop that does not exist, so nobody can probe which shops exist;
 * 4. on a route marked @RequireRole('OWNER'), a STAFF member gets 403 OWNER_ONLY (D-115). They already know the
 *    shop exists, so a 403 reveals nothing, and the admin can tell them to ask the owner.
 */
@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(
    @Inject(ADMIN_IDENTITY) private readonly identity: AdminIdentityVerifier,
    @Inject(ADMIN_REPOSITORY) private readonly admin: AdminRepository,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<AdminRole | undefined>(REQUIRED_ROLE, [context.getHandler(), context.getClass()]);
    const req = context.switchToHttp().getRequest<AdminRequest>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException({ code: 'ADMIN_TOKEN_REQUIRED' });
    const verified = await this.identity.verify(header.slice(7));
    if (!verified) throw new UnauthorizedException({ code: 'ADMIN_TOKEN_INVALID' });

    const user = await this.admin.findUser(verified.authProviderId);
    if (!user) throw new ForbiddenException({ code: 'NO_ACCOUNT' });
    req.adminUser = user;

    const tenantId = req.params['tenantId'];
    if (tenantId === undefined) {
      // A programming error, not a client one: without a shop there is no role to check.
      if (required) throw new Error('RequireRole used on a route without :tenantId');
      return true;
    }
    if (typeof tenantId !== 'string' || !UUID.test(tenantId)) throw new NotFoundException({ code: 'TENANT_NOT_FOUND' });
    const role = await this.admin.findRole(tenantId, user.id);
    if (!role) throw new NotFoundException({ code: 'TENANT_NOT_FOUND' });
    if (required === 'OWNER' && role !== 'OWNER') throw new ForbiddenException({ code: 'OWNER_ONLY' });
    req.adminAccess = { userId: user.id, tenantId, role };
    return true;
  }
}

/** The verified user: `@CurrentAdminUser() user: AdminUser`. */
export const CurrentAdminUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AdminUser => {
  const user = ctx.switchToHttp().getRequest<AdminRequest>().adminUser;
  if (!user) throw new Error('CurrentAdminUser used on a route without AdminAuthGuard');
  return user;
});

/** The verified user acting on the shop of the route: `@CurrentAdmin() access: AdminAccess`. */
export const CurrentAdmin = createParamDecorator((_: unknown, ctx: ExecutionContext): AdminAccess => {
  const access = ctx.switchToHttp().getRequest<AdminRequest>().adminAccess;
  if (!access) throw new Error('CurrentAdmin used on a route without :tenantId or without AdminAuthGuard');
  return access;
});
