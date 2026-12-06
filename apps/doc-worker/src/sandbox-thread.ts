import { parentPort, workerData } from 'node:worker_threads';
import { imageToPdf, rebuildPdf } from './rebuild-pdf.ts';
import { Rejection } from './rejection.ts';
import type { SandboxReply, SandboxTask } from './sandbox.ts';

// Runs inside the thread started by runInSandbox(). Only parsing happens here: no network, no database.
const task = workerData as SandboxTask;

try {
  const result = task.kind === 'rebuild-pdf' ? await rebuildPdf(task.bytes) : await imageToPdf(task.bytes, task.type, task.info);
  parentPort!.postMessage({ ok: true, pdf: result.pdf, pageCount: result.pageCount } satisfies SandboxReply, [result.pdf.buffer as ArrayBuffer]);
} catch (error) {
  const reply: SandboxReply =
    error instanceof Rejection
      ? { ok: false, rejection: error.reason, message: error.message }
      : { ok: false, rejection: null, message: error instanceof Error ? error.message : String(error) };
  parentPort!.postMessage(reply);
}
