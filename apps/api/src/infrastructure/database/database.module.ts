import { Global, Inject, Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { createDbClient, withTenant, type PrismaClient, type TenantTx } from '@selfprint/db';
import { ENV, type Env } from '../../config/env.js';

export const DB = Symbol('DB');

/**
 * The only way application code reaches tenant data.
 * There is deliberately no method to query without a tenant: cross-tenant access will get its own
 * service on a separate BYPASSRLS connection when webhooks and workers need it.
 */
@Injectable()
export class TenantDb {
  constructor(@Inject(DB) private readonly db: PrismaClient) {}

  run<T>(tenantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    return withTenant(this.db, tenantId, fn);
  }
}

@Injectable()
class DbShutdown implements OnModuleDestroy {
  constructor(@Inject(DB) private readonly db: PrismaClient) {}

  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: DB,
      inject: [ENV],
      useFactory: (env: Env) => createDbClient({ connectionString: env.DATABASE_URL, poolSize: env.DB_POOL_SIZE }),
    },
    TenantDb,
    DbShutdown,
  ],
  exports: [TenantDb],
})
export class DatabaseModule {}
