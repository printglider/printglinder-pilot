/**
 * Name of the Postgres setting the RLS policies read (see prisma/migrations/*_rls).
 * `withTenant` sets it at the start of each tenant transaction.
 */
export const TENANT_SETTING = 'app.tenant_id';

/** Absolute path to the SQL migrations, for tools and tests that apply them without the Prisma CLI. */
export const MIGRATIONS_DIR = new URL('../prisma/migrations/', import.meta.url);

export { newId } from './ids.ts';
export { createDbClient, withTenant, type DbClientOptions, type TenantTx } from './client.ts';
export { PrismaClient, Prisma } from './generated/prisma/client.ts';
export * from './generated/prisma/enums.ts';
