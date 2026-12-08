import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { WebSocketServer, type WebSocket } from 'ws';
import { ENV, type Env } from '../../../config/env.js';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { onlineSince } from '../application/agent-liveness.js';
import { hashAgentSecret } from '../application/agent-secrets.js';
import { AgentSession, CLOSE } from '../application/agent-session.js';
import { AGENT_REPOSITORY, type AgentRepository } from '../application/agent.repository.port.js';
import {
  JOB_DOCUMENT_URLS,
  PRINT_JOB_REPOSITORY,
  type AgentNotifier,
  type JobDocumentUrls,
  type PrintJobRepository,
} from '../application/print-job.repository.port.js';
import { RecordJobEvent } from '../application/record-job-event.use-case.js';

export const AGENT_WS_PATH = '/agent/v1';
const MAX_FRAME_BYTES = 64 * 1024;

/**
 * WebSocket endpoint for Edge Connectors (D-096), on the same port as the HTTP API.
 * - Authenticates on the HTTP upgrade with `Authorization: Bearer <agentKey>`: a bad key never gets a socket.
 * - One session per agent; a second connection with the same key replaces the first.
 * - Every AGENT_ACK_TIMEOUT_SECONDS: close agents whose key was revoked or replaced, send config.sync to agents
 *   whose printers changed, resend unacked messages, look for queued jobs and deliver a printer discovery the admin
 *   asked for (another API instance may have decided any of it, D-117, D-118, D-133).
 *   Every AGENT_HEARTBEAT_SECONDS: printers of silent agents go OFFLINE.
 */
@Injectable()
export class WsAgentGateway implements AgentNotifier, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('AgentGateway');
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
  /** By agentId. keyHash: the key this socket authenticated with, to notice when the admin replaces it (D-118). */
  private readonly sessions = new Map<string, { session: AgentSession; socket: WebSocket; keyHash: string }>();
  private readonly timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    @Inject(AGENT_REPOSITORY) private readonly agents: AgentRepository,
    @Inject(PRINT_JOB_REPOSITORY) private readonly jobs: PrintJobRepository,
    @Inject(JOB_DOCUMENT_URLS) private readonly documentUrls: JobDocumentUrls,
    private readonly recordJobEvent: RecordJobEvent,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    const server: Server = this.adapterHost.httpAdapter.getHttpServer();
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      this.handleUpgrade(req, socket, head).catch((error: unknown) => {
        this.log.error(`upgrade failed: ${error instanceof Error ? error.message : String(error)}`);
        refuse(socket, 500, 'Internal Server Error');
      });
    });
    // unref: timers never keep the process (or a test run) alive on their own.
    this.timers.push(setInterval(() => void this.tick(), this.env.AGENT_ACK_TIMEOUT_SECONDS * 1000).unref());
    this.timers.push(setInterval(() => void this.sweepOffline(), this.env.AGENT_HEARTBEAT_SECONDS * 1000).unref());
  }

  onApplicationShutdown(): void {
    for (const t of this.timers) clearInterval(t);
    for (const { session, socket } of this.sessions.values()) {
      session.dispose();
      socket.close(CLOSE.SHUTDOWN, 'server shutting down'); // the connector reconnects with backoff
    }
    this.sessions.clear();
    this.wss.close();
  }

  /** AgentNotifier: DispatchPrintJob queued work for this agent. */
  jobsAvailable(agentId: string): void {
    void this.sessions.get(agentId)?.session.deliverPending();
  }

  /** AgentNotifier: an admin changed this agent's printers (D-117). */
  configChanged(agentId: string): void {
    void this.sessions.get(agentId)?.session.syncConfig();
  }

  /** AgentNotifier: the admin asked this agent which printers it sees (D-133). */
  discoveryRequested(agentId: string): void {
    void this.sessions.get(agentId)?.session.deliverDiscovery();
  }

  /** AgentNotifier: the admin revoked this agent or gave it a new pairing code (D-118). */
  credentialsRevoked(agentId: string): void {
    this.disconnectRevoked(agentId);
  }

  /**
   * For every connected agent: close it if its key stopped working, send config.sync if its printers changed (both
   * may have been decided on another API instance), resend overdue reliable messages and deliver queued jobs.
   * Public so tests can run it on demand.
   */
  async tick(): Promise<void> {
    await Promise.all(
      [...this.sessions.entries()].map(async ([agentId, { session, keyHash }]) => {
        try {
          const state = await this.agents.loadSessionState(session.agent);
          if (!state || state.revoked || state.keyHash !== keyHash) return this.disconnectRevoked(agentId);
          session.resendOverdue();
          await session.syncConfig(state.configVersion);
          await session.deliverPending();
          await session.deliverDiscovery(state.discoveryId);
        } catch (error) {
          // One agent's failure must not stop the others; the next tick tries again.
          this.log.error(`tick failed for agent ${agentId}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }),
    );
  }

  /** Printers of agents with no heartbeat for MISSED_HEARTBEATS intervals go OFFLINE (D-092). */
  async sweepOffline(): Promise<number> {
    const now = this.clock.now();
    const cutoff = onlineSince(now, this.env.AGENT_HEARTBEAT_SECONDS);
    try {
      const changed = await this.agents.markSilentAgentsOffline(cutoff, now);
      if (changed > 0) this.log.warn(`${changed} printer(s) marked OFFLINE: no heartbeat from their agent`);
      return changed;
    } catch (error) {
      this.log.error(`offline sweep failed: ${error instanceof Error ? error.message : String(error)}`);
      return 0;
    }
  }

  /** Number of connected agents (health and tests). */
  get connectedAgents(): number {
    return this.sessions.size;
  }

  /** Closes an agent's socket with 4401 (pair again). Its unacked work stays in the database. */
  private disconnectRevoked(agentId: string): void {
    const entry = this.sessions.get(agentId);
    if (!entry) return;
    this.sessions.delete(agentId);
    entry.session.dispose();
    entry.socket.close(CLOSE.CREDENTIALS_REVOKED, 'credentials revoked: pair again');
    this.log.warn(`agent ${agentId} disconnected: its key was revoked or replaced`);
  }

  private async handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== AGENT_WS_PATH) return refuse(socket, 404, 'Not Found');

    const header = req.headers.authorization;
    const keyHash = header?.startsWith('Bearer ') ? hashAgentSecret(header.slice(7)) : null;
    const agent = keyHash ? await this.agents.findByKeyHash(keyHash) : null;
    // Unknown, revoked and missing keys look the same from outside.
    if (!agent || !keyHash) return refuse(socket, 401, 'Unauthorized');

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      const previous = this.sessions.get(agent.agentId);
      if (previous) {
        previous.session.dispose();
        previous.socket.close(CLOSE.REPLACED, 'replaced by a newer connection');
      }

      const session = new AgentSession(
        agent,
        { send: (text) => ws.send(text), close: (code, reason) => ws.close(code, reason) },
        {
          agents: this.agents,
          jobs: this.jobs,
          recordJobEvent: this.recordJobEvent,
          documentUrls: this.documentUrls,
          clock: this.clock,
          heartbeatSeconds: this.env.AGENT_HEARTBEAT_SECONDS,
          ackTimeoutSeconds: this.env.AGENT_ACK_TIMEOUT_SECONDS,
        },
      );
      this.sessions.set(agent.agentId, { session, socket: ws, keyHash });
      this.log.log(`agent ${agent.agentId} connected`);

      ws.on('message', (data, isBinary) => {
        if (isBinary) return ws.close(1003, 'text frames only');
        void session.receive(data.toString());
      });
      ws.on('close', () => {
        session.dispose();
        if (this.sessions.get(agent.agentId)?.session === session) this.sessions.delete(agent.agentId);
        this.log.log(`agent ${agent.agentId} disconnected`);
      });
      ws.on('error', (error) => this.log.warn(`agent ${agent.agentId} socket error: ${error.message}`));
    });
  }
}

function refuse(socket: Duplex, status: number, text: string): void {
  if (socket.writable) socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}
