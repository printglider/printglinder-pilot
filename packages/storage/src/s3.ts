import {
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { StorageConfig } from './config.ts';

/** A form the browser posts directly to S3: `url` + every field, then the file as the last field "file". */
export interface UploadForm {
  readonly url: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly expiresAt: Date;
}

/**
 * Thin wrapper over the AWS SDK with the two clients D-078 needs:
 * - `internal` makes real calls (HEAD, GET, PUT) through the address this process can reach;
 * - `signer` never calls anything: it only signs URLs for the address the browser/connector uses.
 */
export class ObjectStorage {
  private readonly internal: S3Client;
  private readonly signer: S3Client;

  readonly config: StorageConfig;

  constructor(config: StorageConfig) {
    this.config = config;
    this.internal = makeClient(config, config.endpoint);
    this.signer = makeClient(config, config.publicEndpoint);
  }

  /**
   * Presigned POST: S3 itself rejects the upload if the key, the Content-Type or the size do not match
   * the signed policy (D-081). A presigned PUT cannot limit the size, so it is not used for uploads.
   */
  async createUploadForm(input: {
    bucket: string;
    key: string;
    contentType: string;
    maxBytes: number;
    expiresInSeconds: number;
    now: Date;
  }): Promise<UploadForm> {
    const post = await createPresignedPost(this.signer, {
      Bucket: input.bucket,
      Key: input.key,
      Expires: input.expiresInSeconds,
      Conditions: [
        ['content-length-range', 1, input.maxBytes],
        ['eq', '$Content-Type', input.contentType],
      ],
      Fields: { 'Content-Type': input.contentType },
    });
    return { url: post.url, fields: post.fields, expiresAt: new Date(input.now.getTime() + input.expiresInSeconds * 1000) };
  }

  /** Presigned GET for a browser or the edge connector. Signing is local: no network call. */
  signedDownloadUrl(bucket: string, key: string, expiresInSeconds: number): Promise<string> {
    return getSignedUrl(this.signer, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: expiresInSeconds });
  }

  /** Size in bytes, or null if the object does not exist. */
  async sizeOf(bucket: string, key: string): Promise<number | null> {
    try {
      const head = await this.internal.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return head.ContentLength ?? 0;
    } catch (error) {
      if (error instanceof NotFound || (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)) {
        return null;
      }
      throw error;
    }
  }

  /** Downloads a whole object into memory, refusing anything above `maxBytes`. */
  async download(bucket: string, key: string, maxBytes: number): Promise<Uint8Array> {
    const res = await this.internal.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    if ((res.ContentLength ?? 0) > maxBytes) throw new Error(`Object ${key} exceeds ${maxBytes} bytes`);
    if (!res.Body) throw new Error(`Object ${key} has no body`);
    const bytes = await res.Body.transformToByteArray();
    if (bytes.byteLength > maxBytes) throw new Error(`Object ${key} exceeds ${maxBytes} bytes`);
    return bytes;
  }

  async upload(bucket: string, key: string, body: Uint8Array, contentType: string): Promise<void> {
    await this.internal.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
  }
}

function makeClient(config: StorageConfig, endpoint: string | undefined): S3Client {
  return new S3Client({
    region: config.region,
    ...(endpoint ? { endpoint, forcePathStyle: true } : {}), // local S3 serves path-style URLs only
    ...(config.credentials ? { credentials: config.credentials } : {}),
  });
}
