import { Inject, Injectable } from '@nestjs/common';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { AGENT_NOTIFIER, type AgentNotifier } from '../../agents/application/print-job.repository.port.js';
import type { AdminAccess } from './admin-identity.port.js';
import {
  SHOP_SETUP_REPOSITORY,
  type PrinterFields,
  type PrinterWriteResult,
  type ShopSetupRepository,
} from './shop-setup.repository.port.js';

/**
 * Creates and changes printers (D-117), linking them to a device of the LAN or not (D-131, D-134). When a change
 * reaches what a connector sees, the repository bumps that connector's config_version in the same transaction, and
 * this use case tells the gateway: if the connector is connected to this instance it gets config.sync at once; if it
 * is connected to another one, that instance's periodic tick sees the new version and sends it (the same pattern as
 * print jobs, D-096).
 */
@Injectable()
export class ManagePrinters {
  constructor(
    @Inject(SHOP_SETUP_REPOSITORY) private readonly setup: ShopSetupRepository,
    @Inject(AGENT_NOTIFIER) private readonly notifier: AgentNotifier,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async create(access: AdminAccess, fields: PrinterFields): Promise<PrinterWriteResult> {
    return this.notify(await this.setup.createPrinter(access.tenantId, fields));
  }

  /** Linking a discovered device is this same call: { agentId, ippUri, deviceUuid } (D-134). */
  async update(access: AdminAccess, printerId: string, patch: Partial<PrinterFields>): Promise<PrinterWriteResult> {
    return this.notify(await this.setup.updatePrinter(access.tenantId, printerId, patch, this.clock.now()));
  }

  private notify(result: PrinterWriteResult): PrinterWriteResult {
    // After the commit: a connector must never receive a config the database does not have.
    if (result.ok) for (const agentId of result.resync) this.notifier.configChanged(agentId);
    return result;
  }
}
