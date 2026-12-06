import { Worker } from 'node:worker_threads';
import type { ImageInfo } from './image-info.ts';
import type { RebuiltPdf } from './rebuild-pdf.ts';
import { Rejection } from './rejection.ts';

export type SandboxTask =
  | { readonly kind: 'rebuild-pdf'; readonly bytes: Uint8Array }
  | { readonly kind: 'image-to-pdf'; readonly bytes: Uint8Array; readonly type: 'image/jpeg' | 'image/png'; readonly info: ImageInfo };

export interface SandboxLimits {
  readonly timeoutMs: number;
  /** Heap limit of the thread. A file that needs more is a bomb or a bug: the thread dies, not the worker. */
  readonly memoryMb: number;
}

/**
 * Parses the untrusted file in a separate thread with its own memory limit and a timeout (D-085).
 * If the thread runs out of memory or time it is killed and the job fails (and is retried, then
 * rejected as PROCESSING_FAILED); the worker process keeps serving other documents.
 */
export function runInSandbox(task: SandboxTask, limits: SandboxLimits): Promise<RebuiltPdf> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./sandbox-thread.ts', import.meta.url), {
      workerData: task,
      resourceLimits: { maxOldGenerationSizeMb: limits.memoryMb, maxYoungGenerationSizeMb: 64 },
    });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error(`sandbox timed out after ${limits.timeoutMs} ms`))), limits.timeoutMs);

    worker.once('message', (msg: SandboxReply) =>
      finish(() => {
        if (msg.ok) resolve({ pdf: msg.pdf, pageCount: msg.pageCount });
        else if (msg.rejection) reject(new Rejection(msg.rejection, msg.message));
        else reject(new Error(msg.message));
      }),
    );
    worker.once('error', (error) => finish(() => reject(error))); // includes ERR_WORKER_OUT_OF_MEMORY
    worker.once('exit', (code) => finish(() => reject(new Error(`sandbox exited with code ${code}`))));
  });
}

export type SandboxReply =
  | { readonly ok: true; readonly pdf: Uint8Array; readonly pageCount: number }
  | { readonly ok: false; readonly rejection: Rejection['reason'] | null; readonly message: string };
