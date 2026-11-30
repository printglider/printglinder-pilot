import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.ts';

export interface DbClientOptions {
  readonly connectionString: string;
  /** Max connections in this process's pool. */
  readonly poolSize?: number;
}

/** Prisma 7 talks to Postgres through a driver adapter (node-postgres here). */
export function createDbClient(options: DbClientOptions): PrismaClient {
  const adapter = new PrismaPg({ connectionString: options.connectionString, max: options.poolSize ?? 10 });
  return new PrismaClient({ adapter });
}

/** Transaction client handed to code running inside a tenant scope. */
export type TenantTx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

/**
 * Runs `fn` in a transaction where Row Level Security sees only `tenantId`'s rows.
 * `set_config(..., true)` is local to the transaction, so the pooled connection is clean afterwards.
 */
export function withTenant<T>(db: PrismaClient, tenantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    return fn(tx);
  });
}
