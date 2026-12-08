import { DEFAULT_MAX_UPLOAD_BYTES } from '@selfprint/domain';
import { z } from 'zod';

/**
 * Every environment variable the API reads, validated once at startup.
 * A missing or malformed value stops the process before it accepts traffic.
 */
const EnvSchema = z
  .object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Connection as the application role (no BYPASSRLS): tenant isolation applies. */
  DATABASE_URL: z.string().startsWith('postgres'),
  DB_POOL_SIZE: z.coerce.number().int().positive().default(10),
  /**
   * Connection as the system role (BYPASSRLS), used ONLY for the cross-tenant lookups listed on SystemDb
   * (D-090, D-101, D-103). Everything else uses DATABASE_URL.
   */
  SYSTEM_DATABASE_URL: z.string().startsWith('postgres'),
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
    /** TEMPORARY flat sales tax in basis points (700 = 7 %). See D-063. */
    SALES_TAX_BPS: z.coerce.number().int().min(0).max(10_000).optional(),
    /** How long a price stays valid before the customer must pay. */
    QUOTE_TTL_MINUTES: z.coerce.number().int().min(1).max(120).default(15),
    /** Largest file a customer may upload (D-082). S3 enforces it through the signed upload policy. */
    MAX_UPLOAD_BYTES: z.coerce.number().int().min(1).default(DEFAULT_MAX_UPLOAD_BYTES),
    /** How long the presigned upload form stays valid. */
    UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
    /** How long a preview image URL stays valid; the checkout gets fresh ones on every GET (D-086). */
    PREVIEW_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(600),
    /**
     * Origin of the checkout, without a trailing slash. Every printer's QR is `<CHECKOUT_BASE_URL>/q/<token>`
     * (D-119). Changing it in production means reprinting every sticker. https:// is required there.
     */
    CHECKOUT_BASE_URL: z
      .url()
      .refine((o) => URL.canParse(o) && new URL(o).origin === o, 'must be an exact origin, e.g. http://localhost:3001')
      .default('http://localhost:3001'),
    /** Public WebSocket URL handed to a connector when it pairs (D-091). */
    AGENT_WS_URL: z.string().regex(/^wss?:\/\/\S+$/).refine(URL.canParse, 'must be a URL').default('ws://localhost:3000/agent/v1'),
    /** How often a connector must send a heartbeat; 3 missed in a row mark its printers OFFLINE (D-092). */
    AGENT_HEARTBEAT_SECONDS: z.coerce.number().int().min(5).max(300).default(15),
    /** A reliable message (config.sync, job.dispatch) without ack is resent after this many seconds (D-021). */
    AGENT_ACK_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(120).default(10),
    /** Validity of the presigned URL the connector downloads the clean PDF with (D-024). */
    AGENT_DOCUMENT_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
    /**
     * Payment provider (D-099). Only "fake" exists until Square or Stripe is chosen; it is refused in production.
     * The fake one is driven by card tokens such as "fake-ok" or "fake-declined" (fake-payment-gateway.ts).
     */
    PAYMENT_PROVIDER: z.enum(['fake']).default('fake'),
    /** Secret the fake provider signs its webhooks with (HMAC-SHA256). Development and tests only. */
    FAKE_PAYMENTS_WEBHOOK_SECRET: z.string().min(16).default('fake-payments-webhook-secret-dev'),
    /** How often the relay captures or voids what the outbox holds (D-101). */
    PAYMENT_RELAY_INTERVAL_SECONDS: z.coerce.number().int().min(1).max(3600).default(5),
    /**
     * Login provider of the admin (D-111). Only "fake" until Clerk is wired before production; refused there.
     * The fake one takes `Authorization: Bearer fake-admin:<auth_provider_id>`.
     */
    ADMIN_AUTH_PROVIDER: z.enum(['fake']).default('fake'),
    /** How often the sweeps close abandoned orders and resolve PENDING payments (D-106, D-107). */
    SWEEP_INTERVAL_SECONDS: z.coerce.number().int().min(5).max(3600).default(60),
    /** How often the attention report and the cleanup of old webhook events run (D-108, D-109). */
    HOUSEKEEPING_INTERVAL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(3600),
    /**
     * Comma-separated exact origins of the frontends allowed to call the API from a browser (D-076).
     * Empty = no browser origin allowed (fail-closed). Never "*".
     */
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((raw) => raw.split(',').map((o) => o.trim()).filter(Boolean))
      .pipe(
        z.array(
          z.url().refine((o) => URL.canParse(o) && new URL(o).origin === o, 'must be an exact origin, e.g. http://localhost:3001'),
        ),
      ),
  })
  .superRefine((env, ctx) => {
    // In production the tax rate must be set on purpose, never defaulted to 0.
    if (env.NODE_ENV === 'production' && env.SALES_TAX_BPS === undefined) {
      ctx.addIssue({ code: 'custom', path: ['SALES_TAX_BPS'], message: 'required in production' });
    }
    if (env.NODE_ENV === 'production' && env.PAYMENT_PROVIDER === 'fake') {
      ctx.addIssue({ code: 'custom', path: ['PAYMENT_PROVIDER'], message: 'the fake provider is not allowed in production' });
    }
    if (env.NODE_ENV === 'production' && env.ADMIN_AUTH_PROVIDER === 'fake') {
      ctx.addIssue({ code: 'custom', path: ['ADMIN_AUTH_PROVIDER'], message: 'the fake admin login is not allowed in production' });
    }
    if (env.NODE_ENV === 'production' && !env.CHECKOUT_BASE_URL.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', path: ['CHECKOUT_BASE_URL'], message: 'must be https:// in production' });
    }
    if (env.NODE_ENV === 'production' && !env.AGENT_WS_URL.startsWith('wss://')) {
      ctx.addIssue({ code: 'custom', path: ['AGENT_WS_URL'], message: 'must be wss:// in production' });
    }
  })
  .transform((env) => ({ ...env, SALES_TAX_BPS: env.SALES_TAX_BPS ?? 0 }));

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
