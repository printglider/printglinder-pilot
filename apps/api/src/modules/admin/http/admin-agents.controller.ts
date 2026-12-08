import {
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import type { AgentResponse, PairingCodeResponse, PrinterDiscoveryResponse, RevokeAgentResponse } from '@selfprint/api-contract';
import type { z } from 'zod';
import { ZodBody } from '../../../common/http/zod-body.pipe.js';
import type { AdminAccess } from '../application/admin-identity.port.js';
import { DiscoverPrinters } from '../application/discover-printers.use-case.js';
import { ManageAgents } from '../application/manage-agents.use-case.js';
import { AdminAuthGuard, CurrentAdmin, RequireRole } from './admin-auth.guard.js';
import { presentAgent, presentDiscovery, presentPairingCode, presentRevocation } from './admin-presenters.js';
import { AgentCreateBody, PrinterDiscoveryBody } from './admin-setup.schemas.js';

/**
 * The shop's Edge Connectors (block 6b, D-118). Every member sees them; only the OWNER adds, re-pairs or revokes.
 * A pairing code is shown once (only its hash is stored) and is valid for 15 minutes (D-091).
 * Every member sees a connector's search for printers; only the OWNER starts one (D-132).
 */
@Controller('admin/tenants/:tenantId/agents')
@UseGuards(AdminAuthGuard)
export class AdminAgentsController {
  constructor(
    private readonly agents: ManageAgents,
    private readonly discovery: DiscoverPrinters,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@CurrentAdmin() access: AdminAccess): Promise<AgentResponse[]> {
    return (await this.agents.list(access)).map(presentAgent);
  }

  /** A new connector for a location, with its pairing code. 422: the location is not this shop's. */
  @Post()
  @RequireRole('OWNER')
  @Header('Cache-Control', 'no-store')
  async create(@CurrentAdmin() access: AdminAccess, @Body(new ZodBody(AgentCreateBody)) body: z.output<typeof AgentCreateBody>): Promise<PairingCodeResponse> {
    const result = await this.agents.create(access, body);
    if (!result.ok) throw new UnprocessableEntityException({ code: result.reason });
    return presentPairingCode(result.issued);
  }

  /**
   * A new pairing code for this connector, e.g. after replacing the PC. The installed one stops working now: its
   * socket closes with 4401. 409 AGENT_REVOKED: a revoked connector is never paired again; add a new one.
   */
  @Post(':agentId/pairing-code')
  @RequireRole('OWNER')
  @Header('Cache-Control', 'no-store')
  async newPairingCode(@CurrentAdmin() access: AdminAccess, @Param('agentId', ParseUUIDPipe) agentId: string): Promise<PairingCodeResponse> {
    const result = await this.agents.newPairingCode(access, agentId);
    if (result.ok) return presentPairingCode(result.issued);
    if (result.reason === 'AGENT_NOT_FOUND') throw new NotFoundException({ code: result.reason });
    throw new ConflictException({ code: result.reason });
  }

  /**
   * For good: its key stops working, its socket closes (4401), its printers are left without a connector and
   * OFFLINE, and its unfinished jobs go to a person (NEEDS_ATTENTION). Safe to call again.
   */
  @Post(':agentId/revoke')
  @RequireRole('OWNER')
  @HttpCode(200)
  async revoke(@CurrentAdmin() access: AdminAccess, @Param('agentId', ParseUUIDPipe) agentId: string): Promise<RevokeAgentResponse> {
    const result = await this.agents.revoke(access, agentId);
    if (!result.ok) throw new NotFoundException({ code: result.reason });
    return presentRevocation(result);
  }

  /**
   * Asks the connector which printers it sees on its LAN (D-132). 202: the answer comes later, poll the GET below.
   * If a search is still running, that one is returned (with its own probes) and no new one starts.
   * 409 AGENT_OFFLINE: not seen for three heartbeats; 409 AGENT_REVOKED.
   */
  @Post(':agentId/discovery')
  @RequireRole('OWNER')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  async requestDiscovery(
    @CurrentAdmin() access: AdminAccess,
    @Param('agentId', ParseUUIDPipe) agentId: string,
    @Body(new ZodBody(PrinterDiscoveryBody)) body: z.output<typeof PrinterDiscoveryBody>,
  ): Promise<PrinterDiscoveryResponse> {
    const result = await this.discovery.request(access, agentId, body.probe);
    if (result.ok) return presentDiscovery(result.discovery);
    if (result.reason === 'AGENT_NOT_FOUND') throw new NotFoundException({ code: result.reason });
    throw new ConflictException({ code: result.reason });
  }

  /** The connector's last search: PENDING, DONE (with what it found) or EXPIRED. 404 DISCOVERY_NOT_FOUND: none yet. */
  @Get(':agentId/discovery')
  @Header('Cache-Control', 'no-store')
  async currentDiscovery(@CurrentAdmin() access: AdminAccess, @Param('agentId', ParseUUIDPipe) agentId: string): Promise<PrinterDiscoveryResponse> {
    const result = await this.discovery.current(access, agentId);
    if (!result.ok) throw new NotFoundException({ code: result.reason });
    return presentDiscovery(result.discovery);
  }
}
