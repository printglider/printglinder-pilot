import { z } from 'zod';

/**
 * Every environment variable the API reads, validated once at startup.
 * A missing or malformed value stops the process before it accepts traffic.
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Connection as the application role (no BYPASSRLS): tenant isolation applies. */
  DATABASE_URL: z.string().startsWith('postgres'),
  DB_POOL_SIZE: z.coerce.number().int().positive().default(10),
  /** JSON: {"currentKid": 1, "keys": {"1": "<base64, >= 32 bytes>"}} */
  QR_KEYRING: z.string().transform((raw, ctx) => {
    try {
      return z
        .object({ currentKid: z.int(), keys: z.record(z.string(), z.string()) })
        .parse(JSON.parse(raw));
    } catch {
      ctx.addIssue({ code: 'custom', message: 'QR_KEYRING must be JSON {currentKid, keys}' });
      return z.NEVER;
    }
  }),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    // Names only: never print values, they may be secrets.
    const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${problems}`);
  }
  return result.data;
}

export const ENV = Symbol('ENV');
