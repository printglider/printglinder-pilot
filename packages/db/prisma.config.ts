import { defineConfig } from 'prisma/config';

const url = process.env['DATABASE_URL'];
if (!url && process.env['NODE_ENV'] === 'production') {
  throw new Error('DATABASE_URL is required in production');
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // Migrations run with the OWNER role. The API uses another role (see docker/postgres/init.sql, D-047).
    // Fallback = local docker-compose database; only outside production.
    url: url ?? 'postgresql://selfprint_owner:selfprint_owner@localhost:5432/selfprint',
  },
});
