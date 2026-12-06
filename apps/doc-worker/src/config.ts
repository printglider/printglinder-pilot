import { DEFAULT_MAX_UPLOAD_BYTES } from '@selfprint/domain';
import { z } from 'zod';

/** Every setting of the doc-worker, validated at startup. S3_* is validated by @selfprint/storage. */
const WorkerEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** selfprint_system role (BYPASSRLS): the worker processes documents of every shop (D-047). */
  DATABASE_URL: z.string().startsWith('postgres'),
  /** How often to look for work when the queue is empty. */
  POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
  /** A claim older than this is considered abandoned (worker died) and retried. */
  LEASE_SECONDS: z.coerce.number().int().min(30).default(300),
  /** Tries per document before giving up with PROCESSING_FAILED. */
  MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  /** Must match the API's limit (D-082). */
  MAX_UPLOAD_BYTES: z.coerce.number().int().min(1).default(DEFAULT_MAX_UPLOAD_BYTES),
  /** 40 megapixels: any phone photo fits; beyond that it is a decompression bomb or a mistake. */
  MAX_IMAGE_PIXELS: z.coerce.number().int().min(1).default(40_000_000),
  /** Pages rendered as preview images (D-086). */
  PREVIEW_PAGES: z.coerce.number().int().min(0).max(50).default(10),
  /** Time limit for each external program and for the parsing thread. */
  STEP_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60_000),
  /** Heap limit of the parsing thread (D-085). */
  SANDBOX_MEMORY_MB: z.coerce.number().int().min(64).default(512),
});

export type WorkerEnv = z.infer<typeof WorkerEnvSchema>;

export function loadWorkerEnv(source: Record<string, string | undefined> = process.env): WorkerEnv {
  const result = WorkerEnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${problems}`);
  }
  return result.data;
}
