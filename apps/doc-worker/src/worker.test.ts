import { ObjectStorage, storageConfigFromEnv } from '@selfprint/storage';
import { describe, expect, it } from 'vitest';
import { loadWorkerEnv } from './config.ts';
import type { ProcessDeps } from './process-document.ts';
import type { DocumentJob, DocumentQueue } from './queue.ts';
import { imageToPdf, rebuildPdf } from './rebuild-pdf.ts';
import { png, simplePdf } from './test-fixtures.ts';
import { handleJob, type Logger } from './worker.ts';

const T = '01970000-0000-7000-8000-00000000000a';
const O = '01970000-0000-7000-8000-0000000000a1';
const env = loadWorkerEnv({ DATABASE_URL: 'postgresql://x', MAX_ATTEMPTS: '3', PREVIEW_PAGES: '2' });
const job = (attempts: number): DocumentJob => ({ documentId: 'd', tenantId: T, orderId: O, quarantineKey: 'q/key', attempts, maxPages: 50 });

/** Records every call so tests can check WHAT happened and in WHICH order. */
function harness(original: Uint8Array | Error) {
  const calls: string[] = [];
  const storage = new (class extends ObjectStorage {
    override async download(): Promise<Uint8Array> {
      calls.push('download');
      if (original instanceof Error) throw original;
      return original;
    }
    override async upload(_bucket: string, key: string): Promise<void> {
      calls.push(`upload ${key.split('/').pop()}`);
    }
  })(storageConfigFromEnv({ S3_BUCKET_QUARANTINE: 'qq-bucket', S3_BUCKET_CLEAN: 'cc-bucket' }));
  const queue = {
    markClean: async (_: DocumentJob, r: { pageCount: number; previewCount: number }) => {
      calls.push(`clean pages=${r.pageCount} previews=${r.previewCount}`);
      return true;
    },
    markRejected: async (_: DocumentJob, reason: string) => {
      calls.push(`rejected ${reason}`);
      return true;
    },
    release: async () => {
      calls.push('release');
    },
  } as unknown as DocumentQueue;
  const deps: ProcessDeps = {
    tools: { normalize: async (b) => b, renderPreviews: async (_b, n) => Array.from({ length: n }, () => png(1, 1)) },
    sandbox: async (t) => (t.kind === 'rebuild-pdf' ? rebuildPdf(t.bytes) : imageToPdf(t.bytes, t.type, t.info)),
  };
  const log: Logger = { info: () => {}, error: () => {} };
  return { calls, run: (j: DocumentJob) => handleJob(j, { queue, storage, env, deps, log }) };
}

describe('handleJob', () => {
  it('clean file: writes the PDF and previews to S3 BEFORE marking the order READY', async () => {
    const h = harness(await simplePdf(3));
    expect(await h.run(job(1))).toBe('clean');
    expect(h.calls).toEqual([
      'download',
      'upload document.pdf',
      'upload preview-1.png',
      'upload preview-2.png',
      'clean pages=3 previews=2',
    ]);
  });

  it('bad file: rejected for good, nothing written', async () => {
    const h = harness(new TextEncoder().encode('<html>'));
    expect(await h.run(job(1))).toBe('rejected');
    expect(h.calls).toEqual(['download', 'rejected UNSUPPORTED_TYPE']);
  });

  it('temporary failure: lease released for a retry', async () => {
    const h = harness(new Error('S3 unavailable'));
    expect(await h.run(job(1))).toBe('retry');
    expect(h.calls).toEqual(['download', 'release']);
  });

  it('temporary failure on the last attempt: gives up with PROCESSING_FAILED', async () => {
    const h = harness(new Error('S3 unavailable'));
    expect(await h.run(job(3))).toBe('rejected');
    expect(h.calls).toEqual(['download', 'rejected PROCESSING_FAILED']);
  });

  it('a document whose earlier tries crashed the worker is not opened again', async () => {
    const h = harness(await simplePdf(1));
    expect(await h.run(job(4))).toBe('rejected');
    expect(h.calls).toEqual(['rejected PROCESSING_FAILED']);
  });
});
