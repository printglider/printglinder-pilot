import { Global, Inject, Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { createDbClient, withTenant, type PrismaClient, type TenantTx } from '@selfprint/db';
import { ENV, type Env } from '../../config/env.js';

export const DB = Symbol('DB');
export const SYSTEM_DB = Symbol('SYSTEM_DB');

/**
 * The only way application code reaches tenant data.
 * There is deliberately no method to query without a tenant: the few cross-tenant lookups go through
 * SystemDb, on its own connection.
 */
@Injectable()
export class TenantDb {
  constructor(@Inject(DB) private readonly db: PrismaClient) {}

  run<T>(tenantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    return withTenant(this.db, tenantId, fn);
  }
}

/**
 * Cross-tenant access through the system role (BYPASSRLS), D-090.
 * Allowed uses, and nothing else:
 *   - find an edge agent by the hash of its key or pairing code (the tenant is not known yet);
 *   - the periodic sweep that marks printers of silent agents OFFLINE;
 *   - find the tenant of a payment named by a webhook, and deduplicate webhooks (D-103);
 *   - claim settlement commands from the outbox, which holds every shop's (D-101);
 *   - the admin login: the user by its provider id and that user's memberships, before a shop is chosen (D-112);
 *   - the block 5 sweeps (D-110): READ-ONLY lookups by state and age (abandoned orders, stale PENDING payments,
 *     the attention report), and deleting old processed rows of webhook_events, which has no tenant.
 * Every query here must filter by a unique hash or id (or, for the outbox, take whole rows of its own
 * table; for the sweeps, by state and age): there is no RLS to catch a missing filter.
 * Sweeps never write tenant data through here: each change goes through TenantDb.
 * Once the tenant is known, code switches to TenantDb.
 */
@Injectable()
export class SystemDb {
  constructor(@Inject(SYSTEM_DB) private readonly db: PrismaClient) {}

  run<T>(fn: (tx: TenantTx) => Promise<T>): Promise<T> {
    return this.db.$transaction(fn);
  }
}

@Injectable()
class DbShutdown implements OnModuleDestroy {
  constructor(
    @Inject(DB) private readonly db: PrismaClient,
    @Inject(SYSTEM_DB) private readonly systemDb: PrismaClient,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
    if (this.systemDb !== this.db) await this.systemDb.$disconnect();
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
    {
      provide: SYSTEM_DB,
      inject: [ENV],
      // Small pool: only agent lookups, the sweep, webhook lookups and the outbox claim use it.
      useFactory: (env: Env) => createDbClient({ connectionString: env.SYSTEM_DATABASE_URL, poolSize: 2 }),
    },
    TenantDb,
    SystemDb,
    DbShutdown,
  ],
  exports: [TenantDb, SystemDb],
})
export class DatabaseModule {}
