import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { MIGRATIONS_DIR } from './index.ts';

/**
 * Real Postgres (PGlite, WebAssembly) reachable over TCP, so the API connects with the same
 * driver it uses in production. No Docker needed for tests.
 * Shared by the API and the doc-worker tests: `import { startTestDatabase } from '@selfprint/db/testing'`.
 * Never import it from production code.
 */
export interface TestDatabase {
  readonly db: PGlite;
  readonly appUrl: string;
  /** Runs seed SQL as superuser, then leaves the database serving as `app_user` (RLS enforced). */
  seedThenRestrict(sql: string): Promise<void>;
  /** Runs SQL as superuser mid-test (e.g. simulate the doc-worker), then restores `app_user`. */
  asSuperuser<T>(fn: (db: PGlite) => Promise<T>): Promise<T>;
  stop(): Promise<void>;
}

const migrationsDir = fileURLToPath(MIGRATIONS_DIR);

/** Role with BYPASSRLS for tests of cross-tenant code: `SET LOCAL ROLE` to it inside a transaction. */
export const SYSTEM_ROLE = 'test_system';

export async function startTestDatabase(port: number): Promise<TestDatabase> {
  const db = new PGlite();
  for (const dir of readdirSync(migrationsDir).filter((d) => /^\d+_/.test(d)).sort()) {
    await db.exec(readFileSync(join(migrationsDir, dir, 'migration.sql'), 'utf8'));
  }
  await db.exec(`
    CREATE ROLE app_user NOLOGIN;
    GRANT USAGE ON SCHEMA public TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
    -- Stand-in for selfprint_system (BYPASSRLS). PGlite has a single session, so code that needs the system
    -- role switches to it per transaction with SET LOCAL ROLE (see SYSTEM_ROLE); hence the membership.
    CREATE ROLE ${SYSTEM_ROLE} NOLOGIN BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO ${SYSTEM_ROLE};
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${SYSTEM_ROLE};
    GRANT ${SYSTEM_ROLE} TO app_user;
  `);

  const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
  await server.start();

  return {
    db,
    appUrl: `postgresql://postgres@127.0.0.1:${port}/postgres`,
    seedThenRestrict: async (sql: string) => {
      await db.exec(sql);
      // PGlite has ONE session shared by every socket connection and it ignores the login role,
      // so it would serve the API as superuser (which bypasses RLS). Switch the shared session
      // to the restricted role, the way production connects as a role without BYPASSRLS.
      await db.exec('SET ROLE app_user');
    },
    asSuperuser: async (fn) => {
      await db.exec('RESET ROLE');
      try {
        return await fn(db);
      } finally {
        await db.exec('SET ROLE app_user');
      }
    },
    stop: async () => {
      await server.stop();
      await db.close();
    },
  };
}
