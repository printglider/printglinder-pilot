import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { AgentToCloud, CloudToAgent, PROTOCOL_VERSION, RELIABLE_TYPES } from '@selfprint/edge-protocol';
import type { Clock } from '../../../infrastructure/clock/clock.module.js';
import type { AgentIdentity, AgentRepository } from './agent.repository.port.js';
import { DedupeWindow } from './dedupe-window.js';
import type { AgentJobReport } from './job-state.js';
import type { DispatchableJob, JobDocumentUrls, PrintJobRepository } from './print-job.repository.port.js';
import { discoveryExpiresAt, discoveryStatus, DISCOVERY_TIMEOUT_SECONDS, normalizeDiscoveryResult } from './printer-discovery.js';
import type { RecordJobEvent } from './record-job-event.use-case.js';

/** WebSocket close codes the gateway uses (4000-4999 is the range for applications). */
export const CLOSE = {
  /** The key was revoked or replaced by a new pairing code from the admin: pair again, do not reconnect (D-118). */
  CREDENTIALS_REVOKED: 4401,
  HELLO_REQUIRED: 4400,
  AGENT_MISMATCH: 4403,
  REPLACED: 4409,
  SHUTDOWN: 4503,
} as const;

export interface AgentTransport {
  send(text: string): void;
  close(code: number, reason: string): void;
}

export interface AgentSessionDeps {
  readonly agents: AgentRepository;
  readonly jobs: PrintJobRepository;
  readonly recordJobEvent: RecordJobEvent;
  readonly documentUrls: JobDocumentUrls;
  readonly clock: Clock;
  readonly heartbeatSeconds: number;
  readonly ackTimeoutSeconds: number;
}

type CloudMessageType = CloudToAgent['type'];

/**
 * One connected Edge Connector: the cloud side of packages/edge-protocol/PROTOCOL.md (D-096 to D-098).
 * Knows nothing about WebSockets; the gateway feeds it text frames and gives it a transport.
 * Messages are handled one at a time, in arrival order.
 */
export class AgentSession {
  private readonly log: Logger;
  private helloReceived = false;
  private closed = false;
  private readonly seen = new DedupeWindow(1000);
  /**
   * Reliable messages sent and not acked yet, by message id. `expiresAt`: stop resending after this time (ms), for a
   * printers.discover whose search the cloud already gave up on (D-133).
   */
  private readonly pending = new Map<string, { text: string; sentAt: number; jobId?: string; expiresAt?: number }>();
  /** jobId -> id of the job.dispatch message sent in this session and not acked yet. */
  private readonly dispatching = new Map<string, string>();
  /** Jobs the agent confirmed receiving in this session (ack or job.accepted): never dispatched again here. */
  private readonly delivered = new Set<string>();
  /** configVersion of the last config.sync sent in this session, and its message id while it is not acked. */
  private configVersionSent = 0;
  private configMessageId: string | null = null;
  /**
   * The last discovery this session looked at (sent, or found answered or expired), and the id of its
   * printers.discover while unacked. A search only moves forward (PENDING -> DONE | EXPIRED), so once looked at,
   * the tick never reads it again (D-133).
   */
  private discoveryHandled: string | null = null;
  private discoveryMessageId: string | null = null;
  private queue: Promise<void> = Promise.resolve();

  readonly agent: AgentIdentity;
  private readonly transport: AgentTransport;
  private readonly deps: AgentSessionDeps;

  constructor(agent: AgentIdentity, transport: AgentTransport, deps: AgentSessionDeps) {
    this.agent = agent;
    this.transport = transport;
    this.deps = deps;
    this.log = new Logger(`AgentSession ${agent.agentId}`);
  }

  /** A text frame from the connector. */
  receive(text: string): Promise<void> {
    return this.enqueue(() => this.handle(text));
  }

  /** New work may exist for this agent (DispatchPrintJob or the periodic poll). */
  deliverPending(): Promise<void> {
    return this.enqueue(async () => {
      if (!this.helloReceived) return;
      const open = await this.deps.jobs.findOpenJobs(this.agent);
      for (const job of open) {
        if (job.state === 'DISPATCHED' && !this.dispatching.has(job.jobId) && !this.delivered.has(job.jobId)) {
          await this.sendDispatch(job);
        }
      }
    });
  }

  /**
   * An admin changed this agent's printers (D-117). Sends config.sync if the database holds a newer configVersion
   * than the last one sent. `knownVersion` (read by the gateway's tick) skips the query when nothing changed.
   * Before hello there is nothing to do: hello sends the current config anyway.
   */
  syncConfig(knownVersion?: number): Promise<void> {
    return this.enqueue(async () => {
      if (!this.helloReceived || (knownVersion !== undefined && knownVersion <= this.configVersionSent)) return;
      const config = await this.deps.agents.loadConfig(this.agent);
      if (config.configVersion > this.configVersionSent) this.sendConfig(config);
    });
  }

  /**
   * The admin asked this agent for a printer discovery (D-133). Sends printers.discover if the agent's last search
   * is PENDING and this session has not handled it yet. `knownId` (read by the gateway's tick) skips the query when
   * the search is one this session already handled, or there is none.
   */
  deliverDiscovery(knownId?: string | null): Promise<void> {
    return this.enqueue(async () => {
      if (!this.helloReceived || knownId === null || (knownId !== undefined && knownId === this.discoveryHandled)) return;
      await this.sendPendingDiscovery();
    });
  }

  /** Resends reliable messages whose ack is overdue (D-021), with the same id. */
  resendOverdue(): void {
    const now = this.deps.clock.now().getTime();
    for (const [id, entry] of this.pending) {
      if (entry.expiresAt !== undefined && now >= entry.expiresAt) {
        this.pending.delete(id); // the cloud no longer waits for it: resending would only make the agent search for nothing
        continue;
      }
      if (now - entry.sentAt >= this.deps.ackTimeoutSeconds * 1000) {
        entry.sentAt = now;
        this.transport.send(entry.text);
      }
    }
  }

  /** The socket is gone: stop sending. Unacked work stays in the database for the next session. */
  dispose(): void {
    this.closed = true;
    this.pending.clear();
  }

  // ---------- incoming ----------

  private enqueue(fn: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(fn).catch((error: unknown) => {
      // Not acked, so the connector resends it later.
      this.log.error(`message handling failed: ${error instanceof Error ? error.message : String(error)}`);
    });
    return this.queue;
  }

  private async handle(text: string): Promise<void> {
    if (this.closed) return;
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      this.log.warn('ignored a frame that is not JSON');
      return;
    }
    const parsed = AgentToCloud.safeParse(json);
    if (!parsed.success) {
      this.log.warn(`ignored an invalid message: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      return;
    }
    const msg = parsed.data;

    if (!this.helloReceived && msg.type !== 'hello') {
      this.transport.close(CLOSE.HELLO_REQUIRED, 'hello first');
      this.closed = true;
      return;
    }
    if (this.seen.has(msg.id)) {
      if (RELIABLE_TYPES.has(msg.type)) this.ack(msg.id);
      return;
    }

    switch (msg.type) {
      case 'hello':
        if (msg.payload.agentId !== this.agent.agentId) {
          this.transport.close(CLOSE.AGENT_MISMATCH, 'agentId does not match the key');
          this.closed = true;
          return;
        }
        await this.onHello(msg.payload.agentVersion, msg.payload.inFlightJobs);
        break;
      case 'heartbeat':
        await this.deps.agents.recordHeartbeat(this.agent, msg.payload.printers, this.deps.clock.now());
        break;
      case 'printer.status':
        await this.deps.agents.recordHeartbeat(this.agent, [msg.payload], this.deps.clock.now());
        break;
      case 'ack':
        this.onAck(msg.payload.ackOf);
        break;
      case 'job.accepted':
        this.markDelivered(msg.payload.jobId);
        await this.deps.recordJobEvent.execute(this.agent, msg.payload.jobId, { type: 'job.accepted' });
        break;
      case 'job.progress':
      case 'job.completed':
      case 'job.failed':
      case 'job.rejected': {
        this.markDelivered(msg.payload.jobId);
        const { jobId, ...report } = msg.payload;
        await this.deps.recordJobEvent.execute(this.agent, jobId, { type: msg.type, ...report } as AgentJobReport);
        break;
      }
      case 'printers.discovered':
        await this.onDiscovered(msg.payload);
        break;
    }

    // Only after the message was handled: if handling threw, no ack and no "seen", so the resend is processed.
    this.seen.add(msg.id);
    if (RELIABLE_TYPES.has(msg.type)) this.ack(msg.id);
  }

  private async onHello(agentVersion: string, inFlight: ReadonlyArray<{ jobId: string }>): Promise<void> {
    await this.deps.agents.recordHello(this.agent, agentVersion, this.deps.clock.now());
    this.helloReceived = true;
    this.send('welcome', {
      agentId: this.agent.agentId,
      heartbeatIntervalSec: this.deps.heartbeatSeconds,
      ackTimeoutSec: this.deps.ackTimeoutSeconds,
    });
    this.sendConfig(await this.deps.agents.loadConfig(this.agent));
    await this.reconcile(new Set(inFlight.map((j) => j.jobId)));
    // A search asked while the agent was away (or connected to another instance) still waits for it.
    await this.sendPendingDiscovery();
  }

  /** Not enqueued: runs inside onHello or deliverDiscovery, which already hold the queue. */
  private async sendPendingDiscovery(): Promise<void> {
    const request = await this.deps.agents.loadDiscoveryRequest(this.agent);
    if (!request || request.discoveryId === this.discoveryHandled) return;
    this.discoveryHandled = request.discoveryId;
    const now = this.deps.clock.now();
    if (discoveryStatus(request, now) !== 'PENDING') return;
    if (this.discoveryMessageId) this.pending.delete(this.discoveryMessageId);
    this.discoveryMessageId = this.send(
      'printers.discover',
      { discoveryId: request.discoveryId, probe: [...request.probe] },
      { expiresAt: discoveryExpiresAt(request.requestedAt).getTime() },
    );
    await this.deps.agents.markDiscoverySent(this.agent, request.discoveryId, now);
  }

  /**
   * printers.discovered (D-133): stored if it answers the agent's current search, it is the first answer and the
   * search has not expired. Otherwise it is ignored, and acked all the same so the agent stops resending it.
   */
  private async onDiscovered(payload: Extract<AgentToCloud, { type: 'printers.discovered' }>['payload']): Promise<void> {
    const now = this.deps.clock.now();
    const saved = await this.deps.agents.saveDiscoveryResult(this.agent, {
      discoveryId: payload.discoveryId,
      result: normalizeDiscoveryResult({ printers: payload.printers, unreachable: payload.unreachable }),
      now,
      requestedAfter: new Date(now.getTime() - DISCOVERY_TIMEOUT_SECONDS * 1000),
    });
    if (!saved) this.log.warn(`ignored printers.discovered for ${payload.discoveryId}: not the current search, already answered or expired`);
    // The answer proves the request arrived, even if its ack was lost.
    if (this.discoveryMessageId && this.discoveryHandled === payload.discoveryId) {
      this.pending.delete(this.discoveryMessageId);
      this.discoveryMessageId = null;
    }
  }

  /**
   * A newer config.sync supersedes an older one still waiting for its ack: the older one is not resent, so the
   * connector never applies an old printer list after a new one (it also ignores a lower configVersion, PROTOCOL.md).
   */
  private sendConfig(config: { configVersion: number; printers: unknown[] }): void {
    if (this.configMessageId) this.pending.delete(this.configMessageId);
    this.configVersionSent = config.configVersion;
    this.configMessageId = this.send('config.sync', config);
  }

  /**
   * After a reconnect, compare what the agent still has with what the cloud thinks is open (D-023, D-097):
   *   - known to the agent: wait for its final event (it resends it until acked);
   *   - unknown and never accepted (DISPATCHED): send it again, nothing can have been printed;
   *   - unknown but accepted earlier: the agent lost it (e.g. a wiped disk). It may or may not have printed,
   *     so it is never resent: it becomes UNKNOWN and a person decides (NEEDS_ATTENTION).
   */
  private async reconcile(knownByAgent: ReadonlySet<string>): Promise<void> {
    const open = await this.deps.jobs.findOpenJobs(this.agent);
    for (const job of open) {
      if (knownByAgent.has(job.jobId)) continue;
      if (job.state === 'DISPATCHED') {
        await this.sendDispatch(job);
      } else {
        this.log.warn(`job ${job.jobId} was ${job.state} but the agent no longer knows it; marking UNKNOWN`);
        await this.deps.recordJobEvent.execute(this.agent, job.jobId, {
          type: 'job.failed',
          outcome: 'UNKNOWN',
          impressionsCompleted: null,
          errorCode: 'AGENT_LOST_JOB',
        });
      }
    }
  }

  private onAck(ackOf: string): void {
    const entry = this.pending.get(ackOf);
    if (!entry) return;
    this.pending.delete(ackOf);
    if (ackOf === this.configMessageId) this.configMessageId = null;
    if (ackOf === this.discoveryMessageId) this.discoveryMessageId = null;
    if (entry.jobId) this.markDelivered(entry.jobId);
  }

  private markDelivered(jobId: string): void {
    this.delivered.add(jobId);
    const messageId = this.dispatching.get(jobId);
    if (messageId) {
      this.dispatching.delete(jobId);
      this.pending.delete(messageId);
    }
  }

  // ---------- outgoing ----------

  private async sendDispatch(job: DispatchableJob): Promise<void> {
    const { url, expiresAt } = await this.deps.documentUrls.signedUrl(job.document.cleanKey);
    const id = this.send(
      'job.dispatch',
      {
        jobId: job.jobId,
        orderId: job.orderId,
        printerId: job.printerId,
        jobName: `SP-${job.shortCode}`,
        document: {
          url,
          urlExpiresAt: expiresAt.toISOString(),
          sha256: job.document.sha256,
          sizeBytes: job.document.sizeBytes,
          pageCount: job.document.pageCount,
        },
        options: job.options,
        expectedImpressions: job.expectedImpressions,
      },
      { jobId: job.jobId },
    );
    this.dispatching.set(job.jobId, id);
  }

  private ack(ackOf: string): void {
    this.send('ack', { ackOf });
  }

  /** Builds, validates and sends a message; reliable ones are kept until acked. Returns the message id. */
  private send(type: CloudMessageType, payload: unknown, tracking: { jobId?: string; expiresAt?: number } = {}): string {
    const message = { v: PROTOCOL_VERSION, id: randomUUID(), type, sentAt: this.deps.clock.now().toISOString(), payload };
    // Our own messages are checked against the contract too: a bug here must not reach the connector.
    const text = JSON.stringify(CloudToAgent.parse(message));
    if (RELIABLE_TYPES.has(type)) this.pending.set(message.id, { text, sentAt: this.deps.clock.now().getTime(), ...tracking });
    if (!this.closed) this.transport.send(text);
    return message.id;
  }
}
