import { z } from 'zod';

/**
 * S3 settings shared by the API and the doc-worker (D-080).
 * In AWS only the region and bucket names are set: credentials come from the IAM role and the
 * endpoint is the real S3. Locally (Docker) the endpoints point at RustFS (D-073, D-078).
 */
const StorageEnvSchema = z.object({
  /** Where this process reaches S3. Locally inside Docker: http://s3:9000. Unset in AWS. */
  S3_ENDPOINT: z.url().optional(),
  /**
   * Host used to SIGN URLs that a browser or the edge connector will open. A presigned URL is only
   * valid for the host it was signed for (D-078). Defaults to S3_ENDPOINT.
   */
  S3_PUBLIC_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  /** Only for local S3. In AWS leave both unset so the SDK uses the task's IAM role. */
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_BUCKET_QUARANTINE: z.string().min(3),
  S3_BUCKET_CLEAN: z.string().min(3),
});

export interface StorageConfig {
  readonly endpoint: string | undefined;
  readonly publicEndpoint: string | undefined;
  readonly region: string;
  readonly credentials: { readonly accessKeyId: string; readonly secretAccessKey: string } | undefined;
  readonly buckets: { readonly quarantine: string; readonly clean: string };
}

/** Reads and validates the S3_* variables. Throws with variable names only, never values. */
export function storageConfigFromEnv(source: Record<string, string | undefined>): StorageConfig {
  const result = StorageEnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid storage environment: ${problems}`);
  }
  const env = result.data;
  if ((env.S3_ACCESS_KEY_ID === undefined) !== (env.S3_SECRET_ACCESS_KEY === undefined)) {
    throw new Error('Invalid storage environment: set both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or neither');
  }
  return {
    endpoint: env.S3_ENDPOINT,
    publicEndpoint: env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT,
    region: env.S3_REGION,
    credentials:
      env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
        ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY }
        : undefined,
    buckets: { quarantine: env.S3_BUCKET_QUARANTINE, clean: env.S3_BUCKET_CLEAN },
  };
}
