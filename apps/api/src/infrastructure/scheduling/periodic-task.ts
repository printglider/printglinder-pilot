import { Logger } from '@nestjs/common';

/**
 * Runs `work` every `intervalMs` inside the API process (D-101, D-105).
 *
 * - While it waits it costs nothing: the timer is an entry in Node's event loop, not a thread.
 * - `unref()`: the timer never keeps the process alive on shutdown.
 * - Never two passes at once in this process. Several API instances may run the same task at the same time,
 *   so `work` must be safe to run twice (conditional updates, or SKIP LOCKED claims).
 * - A failing pass is logged and the next one runs as usual.
 */
export class PeriodicTask {
  private readonly log: Logger;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly name: string,
    private readonly intervalMs: number,
    private readonly work: () => Promise<void>,
  ) {
    this.log = new Logger(name);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass. Public so tests drive it instead of waiting for the timer. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.work();
    } catch (error) {
      this.log.error(`${this.name} pass failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
