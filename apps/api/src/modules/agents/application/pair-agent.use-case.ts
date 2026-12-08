import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../../config/env.js';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { generateAgentKey, hashAgentSecret } from './agent-secrets.js';
import { AGENT_REPOSITORY, type AgentRepository } from './agent.repository.port.js';

export type PairAgentResult =
  | { readonly ok: true; readonly agentId: string; readonly agentKey: string; readonly wsUrl: string }
  | { readonly ok: false; readonly reason: 'PAIRING_CODE_INVALID' };

/**
 * Use case: a connector redeems the 8-character code shown in the admin panel (D-020, D-091).
 * Wrong, used, expired and revoked codes all give the same answer, so nobody learns which codes exist.
 */
@Injectable()
export class PairAgent {
  constructor(
    @Inject(AGENT_REPOSITORY) private readonly agents: AgentRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async execute(input: { pairingCode: string; agentVersion: string }): Promise<PairAgentResult> {
    const agentKey = generateAgentKey();
    const agent = await this.agents.redeemPairingCode({
      codeHash: hashAgentSecret(input.pairingCode),
      keyHash: hashAgentSecret(agentKey),
      agentVersion: input.agentVersion,
      now: this.clock.now(),
    });
    if (!agent) return { ok: false, reason: 'PAIRING_CODE_INVALID' };
    // The key leaves the server once, here. Only its hash is stored.
    return { ok: true, agentId: agent.agentId, agentKey, wsUrl: this.env.AGENT_WS_URL };
  }
}
