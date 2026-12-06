/**
 * Local development only: creates the two S3 buckets in the local S3 server (RustFS, see docker-compose.yml),
 * with CORS for the local frontends and automatic expiry. Idempotent: safe to run on every `docker compose up`.
 * In AWS the buckets come from Terraform, never from this script (D-074).
 */
import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand,
  S3Client,
} from '@aws-sdk/client-s3';

if (process.env['NODE_ENV'] === 'production') throw new Error('init-storage must never run in production');

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} (see docker-compose.yml)`);
  return value;
}

const s3 = new S3Client({
  endpoint: required('S3_ENDPOINT'),
  region: process.env['S3_REGION'] ?? 'us-east-1',
  forcePathStyle: true, // RustFS serves only path-style URLs: http://host:9000/<bucket>/<key>
  credentials: { accessKeyId: required('S3_ACCESS_KEY_ID'), secretAccessKey: required('S3_SECRET_ACCESS_KEY') },
});

const origins = (process.env['CORS_ORIGINS'] ?? '').split(',').map((o) => o.trim()).filter(Boolean);

// quarantine: the customer's file exactly as uploaded, before validation. clean: sanitized PDF + previews.
const buckets = [
  { name: required('S3_BUCKET_QUARANTINE'), expireDays: 1 },
  { name: required('S3_BUCKET_CLEAN'), expireDays: 7 },
];

for (const { name, expireDays } of buckets) {
  try {
    await s3.send(new HeadBucketCommand({ Bucket: name }));
  } catch {
    await s3.send(new CreateBucketCommand({ Bucket: name }));
  }
  // The browser uploads with a presigned POST and reads previews with a presigned GET (D-070).
  await s3.send(
    new PutBucketCorsCommand({
      Bucket: name,
      CORSConfiguration: {
        CORSRules: [{ AllowedOrigins: origins, AllowedMethods: ['GET', 'POST'], AllowedHeaders: ['*'], MaxAgeSeconds: 3000 }],
      },
    }),
  );
  await s3.send(
    new PutBucketLifecycleConfigurationCommand({
      Bucket: name,
      LifecycleConfiguration: {
        Rules: [{ ID: 'expire-all', Status: 'Enabled', Filter: { Prefix: '' }, Expiration: { Days: expireDays } }],
      },
    }),
  );
  console.log(`Bucket ready: ${name} (CORS: ${origins.join(', ') || 'none'}; objects expire after ${expireDays} d)`);
}
