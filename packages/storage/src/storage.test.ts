import { describe, expect, it } from 'vitest';
import { storageConfigFromEnv } from './config.ts';
import { cleanPdfKey, originalKey, previewKey } from './keys.ts';
import { ObjectStorage } from './s3.ts';

const T = '01930000-0000-7000-8000-0000000000aa';
const O = '01a24c7f-9911-7d90-8577-dc498a86a1d7';
const localEnv = {
  S3_ENDPOINT: 'http://s3:9000',
  S3_PUBLIC_ENDPOINT: 'http://localhost:9000',
  S3_ACCESS_KEY_ID: 'k',
  S3_SECRET_ACCESS_KEY: 's',
  S3_BUCKET_QUARANTINE: 'q-bucket',
  S3_BUCKET_CLEAN: 'c-bucket',
};

describe('keys', () => {
  it('builds tenant-scoped keys', () => {
    expect(originalKey(T, O)).toBe(`tenants/${T}/orders/${O}/original`);
    expect(cleanPdfKey(T, O)).toBe(`tenants/${T}/orders/${O}/document.pdf`);
    expect(previewKey(T, O, 3)).toBe(`tenants/${T}/orders/${O}/preview-3.png`);
  });

  it('refuses anything that is not a UUID, so no path tricks reach S3', () => {
    expect(() => originalKey('../other', O)).toThrow();
    expect(() => originalKey(T, `${O}/../../x`)).toThrow();
    expect(() => previewKey(T, O, 0)).toThrow();
  });
});

describe('storageConfigFromEnv', () => {
  it('defaults the public endpoint to the internal one', () => {
    const c = storageConfigFromEnv({ ...localEnv, S3_PUBLIC_ENDPOINT: undefined });
    expect(c.publicEndpoint).toBe('http://s3:9000');
  });

  it('works with buckets only, as in AWS (IAM role, real S3)', () => {
    const c = storageConfigFromEnv({ S3_BUCKET_QUARANTINE: 'q-bucket', S3_BUCKET_CLEAN: 'c-bucket' });
    expect(c).toMatchObject({ endpoint: undefined, credentials: undefined, region: 'us-east-1' });
  });

  it('rejects half a credential pair and missing buckets, naming variables but not values', () => {
    expect(() => storageConfigFromEnv({ ...localEnv, S3_SECRET_ACCESS_KEY: undefined })).toThrow(/S3_ACCESS_KEY_ID/);
    expect(() => storageConfigFromEnv({ ...localEnv, S3_BUCKET_CLEAN: undefined })).toThrow(/S3_BUCKET_CLEAN/);
  });
});

describe('signing (offline, no S3 needed)', () => {
  const storage = new ObjectStorage(storageConfigFromEnv(localEnv));

  it('signs the upload form for the PUBLIC host with size, type and key locked in the policy', async () => {
    const form = await storage.createUploadForm({
      bucket: 'q-bucket',
      key: originalKey(T, O),
      contentType: 'application/pdf',
      maxBytes: 1000,
      expiresInSeconds: 600,
      now: new Date('2027-01-15T15:00:00Z'),
    });
    expect(form.url).toBe('http://localhost:9000/q-bucket');
    expect(form.expiresAt.toISOString()).toBe('2027-01-15T15:10:00.000Z');
    const policy = JSON.parse(Buffer.from(form.fields['Policy']!, 'base64').toString('utf8'));
    expect(policy.conditions).toEqual(
      expect.arrayContaining([
        ['content-length-range', 1, 1000],
        ['eq', '$Content-Type', 'application/pdf'],
        { key: originalKey(T, O) },
      ]),
    );
  });

  it('signs download URLs for the public host too', async () => {
    const url = new URL(await storage.signedDownloadUrl('c-bucket', previewKey(T, O, 1), 600));
    expect(url.host).toBe('localhost:9000');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
  });
});
