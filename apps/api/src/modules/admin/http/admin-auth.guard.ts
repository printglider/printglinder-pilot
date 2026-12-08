import {
  createParamDecorator,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import { ADMIN_IDENTITY, type AdminAccess, type AdminIdentityVerifier } from '../application/admin-identity.port.js';
import { ADMIN_REPOSITORY, type AdminRepository, type AdminUser } from '../application/admin.repository.port.js';

type AdminRequest = Request & { adminUser?: AdminUser; adminAccess?: AdminAccess };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Protects /admin/** (D-112). `Authorization: Bearer <login token>`:
 * 1. the login provider says who the person is (401 if the token is missing or not valid);
 * 2. that person must exist in `users` (403 NO_ACCOUNT: logged in at the provider, never invited here);
 * 3. on /admin/tenants/:tenantId/**, they must be a member of that shop. Otherwise 404, the same answer as a
 *    shop that does not exist, so nobody can probe which shops exist.
 */
@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(
    @Inject(ADMIN_IDENTITY) private readonly identity: AdminIdentityVerifier,
    @Inject(ADMIN_REPOSITORY) private readonly admin: AdminRepository,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AdminRequest>();
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException({ code: 'ADMIN_TOKEN_REQUIRED' });
    const verified = await this.identity.verify(header.slice(7));
    if (!verified) throw new UnauthorizedException({ code: 'ADMIN_TOKEN_INVALID' });

    const user = await this.admin.findUser(verified.authProviderId);
    if (!user) throw new ForbiddenException({ code: 'NO_ACCOUNT' });
    req.adminUser = user;

    const tenantId = req.params['tenantId'];
    if (tenantId === undefined) return true;
    if (typeof tenantId !== 'string' || !UUID.test(tenantId)) throw new NotFoundException({ code: 'TENANT_NOT_FOUND' });
    const role = await this.admin.findRole(tenantId, user.id);
    if (!role) throw new NotFoundException({ code: 'TENANT_NOT_FOUND' });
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
