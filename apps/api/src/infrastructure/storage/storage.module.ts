import { Global, Module } from '@nestjs/common';
import { ObjectStorage, storageConfigFromEnv } from '@selfprint/storage';

export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

/**
 * S3 access for the whole API (D-080). The S3_* variables are validated here, at startup,
 * by @selfprint/storage, the same code the doc-worker uses. Tests replace it with an in-memory fake.
 */
@Global()
@Module({
  providers: [{ provide: OBJECT_STORAGE, useFactory: () => new ObjectStorage(storageConfigFromEnv(process.env)) }],
  exports: [OBJECT_STORAGE],
})
export class StorageModule {}
