/**
 * doc-worker: takes uploaded files, checks and sanitizes them, and marks the order READY or REJECTED
 * (docs/flujo.md, step 7). Run: pnpm --filter @selfprint/doc-worker start
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { createDbClient } from '@selfprint/db';
import { ObjectStorage, storageConfigFromEnv } from '@selfprint/storage';
import { loadWorkerEnv } from './config.ts';
import { DocumentQueue } from './queue.ts';
import { runInSandbox } from './sandbox.ts';
import { cliPdfTools } from './tools.ts';
import { handleJob, type Logger } from './worker.ts';

const env = loadWorkerEnv();
const storage = new ObjectStorage(storageConfigFromEnv(process.env));
const db = createDbClient({ connectionString: env.DATABASE_URL, poolSize: 2 });
const queue = new DocumentQueue(db, env.LEASE_SECONDS);
const deps = {
  tools: cliPdfTools({ timeoutMs: env.STEP_TIMEOUT_MS }),
  sandbox: (task: Parameters<typeof runInSandbox>[0]) =>
    runInSandbox(task, { timeoutMs: env.STEP_TIMEOUT_MS, memoryMb: env.SANDBOX_MEMORY_MB }),
};
// One JSON line per event, ready for CloudWatch.
const log: Logger = {
  info: (message, fields) => console.log(JSON.stringify({ level: 'info', message, ...fields })),
  error: (message, fields) => console.error(JSON.stringify({ level: 'error', message, ...fields })),
};

let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  // Finish the current document, then exit. Docker/ECS send SIGTERM before killing.
  process.on(signal, () => {
    stopping = true;
  });
}

log.info('doc-worker started', { pollMs: env.POLL_INTERVAL_MS, maxAttempts: env.MAX_ATTEMPTS });
while (!stopping) {
  try {
    const job = await queue.claim();
    if (job) {
      await handleJob(job, { queue, storage, env, deps, log });
      continue; // there may be more waiting
    }
  } catch (error) {
    log.error('poll failed', { error: error instanceof Error ? error.message : String(error) });
  }
  await sleep(env.POLL_INTERVAL_MS);
}
await db.$disconnect();
log.info('doc-worker stopped', {});
