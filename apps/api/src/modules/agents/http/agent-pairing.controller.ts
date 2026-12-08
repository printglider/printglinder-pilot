import { Body, Controller, Header, HttpCode, NotFoundException, Post } from '@nestjs/common';
import { PairRequest, type PairResponse } from '@selfprint/edge-protocol';
import type { z } from 'zod';
import { ZodBody } from '../../../common/http/zod-body.pipe.js';
import { PairAgent } from '../application/pair-agent.use-case.js';

/** Called once by the connector at install time, before it has a key (PROTOCOL.md §1). */
@Controller('agent/v1')
export class AgentPairingController {
  constructor(private readonly pairAgent: PairAgent) {}

  @Post('pair')
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  async pair(@Body(new ZodBody(PairRequest)) body: z.infer<typeof PairRequest>): Promise<z.infer<typeof PairResponse>> {
    const result = await this.pairAgent.execute(body);
    if (!result.ok) throw new NotFoundException({ code: result.reason });
    return { agentId: result.agentId, agentKey: result.agentKey, wsUrl: result.wsUrl };
  }
}
