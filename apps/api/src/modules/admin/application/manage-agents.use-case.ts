import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, type Env } from '../../../config/env.js';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { agentIsOnline } from '../../agents/application/agent-liveness.js';
import { generatePairingCode, hashAgentSecret, PAIRING_CODE_TTL_MINUTES } from '../../agents/application/agent-secrets.js';
import { AGENT_NOTIFIER, type AgentNotifier } from '../../agents/application/print-job.repository.port.js';
import { RecordJobEvent } from '../../agents/application/record-job-event.use-case.js';
import { adminActor, type AdminAccess } from './admin-identity.port.js';
import { agentStatus, type AgentStatus } from './setup-rules.js';
import { SHOP_SETUP_REPOSITORY, type ShopAgent, type ShopSetupRepository } from './shop-setup.repository.port.js';

/** online: seen within the last three heartbeats and not revoked; only an online connector can search for printers (D-132). */
export type AdminAgent = Omit<ShopAgent, 'paired'> & { readonly status: AgentStatus; readonly online: boolean };

/** Shown once: only its hash is stored (D-091). */
export interface IssuedPairingCode {
  readonly agentId: string;
  readonly pairingCode: string;
  readonly expiresAt: Date;
}

export type IssueResult<Reason extends string> =
  | { readonly ok: true; readonly issued: IssuedPairingCode }
  | { readonly ok: false; readonly reason: Reason };

export type RevokeResult =
  | {
      readonly ok: true;
      readonly agentId: string;
      readonly revokedAt: Date;
      /** Printers left without a connector: OFFLINE until the owner attaches another one. */
      readonly detachedPrinters: number;
      /** Jobs it had not finished: now UNKNOWN, their orders in NEEDS_ATTENTION (see GET …/attention). */
      readonly unfinishedJobs: number;
    }
  | { readonly ok: false; readonly reason: 'AGENT_NOT_FOUND' };

/** errorCode of the jobs a revocation leaves without an outcome (job.failed, outcome UNKNOWN). */
export const AGENT_REVOKED_ERROR = 'AGENT_REVOKED';

/**
 * The shop's connectors (D-118): add one, give it a new pairing code, revoke it.
 * Anything that makes the current key stop working also closes its socket: at once if it is connected to this
 * instance, and within one gateway tick if it is connected to another (the tick compares the key and revoked_at).
 */
@Injectable()
export class ManageAgents {
  private readonly log = new Logger('ManageAgents');

  constructor(
    @Inject(SHOP_SETUP_REPOSITORY) private readonly setup: ShopSetupRepository,
    @Inject(AGENT_NOTIFIER) private readonly notifier: AgentNotifier,
    private readonly recordJobEvent: RecordJobEvent,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async list(access: AdminAccess): Promise<AdminAgent[]> {
    const now = this.clock.now();
    const agents = await this.setup.listAgents(access.tenantId);
    return agents.map(({ paired, ...a }) => ({
      ...a,
      status: agentStatus({ ...a, paired }, now),
      online: agentIsOnline(a, now, this.env.AGENT_HEARTBEAT_SECONDS),
    }));
  }

  async create(access: AdminAccess, input: { locationId: string; name: string }): Promise<IssueResult<'LOCATION_NOT_FOUND'>> {
    const code = this.newCode();
    const created = await this.setup.createAgent(access.tenantId, { ...input, pairingCodeHash: code.hash, pairingExpiresAt: code.expiresAt });
    if (!created.ok) return created;
    return { ok: true, issued: { agentId: created.agentId, pairingCode: code.value, expiresAt: code.expiresAt } };
  }

  /** E.g. the shop replaced the PC: the old install stops working, the new one pairs with this code. */
  async newPairingCode(access: AdminAccess, agentId: string): Promise<IssueResult<'AGENT_NOT_FOUND' | 'AGENT_REVOKED'>> {
    const code = this.newCode();
    const replaced = await this.setup.replacePairingCode(access.tenantId, { agentId, pairingCodeHash: code.hash, pairingExpiresAt: code.expiresAt });
    if (!replaced.ok) return replaced;
    // Its jobs stay with it: the new install says hello without them and reconciliation decides (D-097).
    this.notifier.credentialsRevoked(agentId);
    return { ok: true, issued: { agentId, pairingCode: code.value, expiresAt: code.expiresAt } };
  }

  /**
   * For good (a stolen or retired PC). Its unfinished jobs may or may not have printed, so each one becomes
   * UNKNOWN and its order NEEDS_ATTENTION: a person decides (D-010), with the money still held.
   * Calling it again finishes the job of a call that failed half-way.
   */
  async revoke(access: AdminAccess, agentId: string): Promise<RevokeResult> {
    const revoked = await this.setup.revokeAgent(access.tenantId, agentId, this.clock.now());
    if (!revoked.ok) return revoked;
    this.notifier.credentialsRevoked(agentId);

    const agent = { agentId, tenantId: access.tenantId };
    for (const jobId of revoked.openJobIds) {
      // The same path as a connector reporting "outcome unknown": the job is UNKNOWN and the order moves only as
      // decideJobEvent allows (QUEUED/PRINTING -> NEEDS_ATTENTION), with the person who revoked in the history.
      const result = await this.recordJobEvent.execute(
        agent,
        jobId,
        { type: 'job.failed', outcome: 'UNKNOWN', impressionsCompleted: null, errorCode: AGENT_REVOKED_ERROR },
        adminActor(access.userId),
      );
      if (result !== 'APPLIED') this.log.warn(`job ${jobId} of revoked agent ${agentId}: ${result}`);
    }
    return { ok: true, agentId, revokedAt: revoked.revokedAt, detachedPrinters: revoked.detachedPrinters, unfinishedJobs: revoked.openJobIds.length };
  }

  private newCode() {
    const value = generatePairingCode();
    return { value, hash: hashAgentSecret(value), expiresAt: new Date(this.clock.now().getTime() + PAIRING_CODE_TTL_MINUTES * 60_000) };
  }
}
