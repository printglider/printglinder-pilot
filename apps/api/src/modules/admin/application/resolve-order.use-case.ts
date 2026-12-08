import { Inject, Injectable } from '@nestjs/common';
import { DispatchPrintJob } from '../../agents/application/dispatch-print-job.use-case.js';
import { adminActor, type AdminAccess } from './admin-identity.port.js';
import { ADMIN_REPOSITORY, type AdminRepository, type ResolutionAction, type ResolveResult } from './admin.repository.port.js';

export type ResolveOrderResult = ResolveResult | { readonly ok: false; readonly reason: 'PRINTER_NOT_ACCEPTING_ORDERS' };

/**
 * A person at the shop decides what happens to an order the system could not settle on its own (D-113):
 *
 * | Order            | CAPTURE                    | VOID                     | REPRINT                         |
 * |------------------|----------------------------|--------------------------|---------------------------------|
 * | NEEDS_ATTENTION  | -> COMPLETED, charge       | -> CANCELLED, release    | -> QUEUED, new job, money held  |
 * | PARTIAL          | charge everything          | release (customer free)  | not allowed (final state)       |
 *
 * Money always moves through the outbox, in the same transaction as the decision (D-101). Charging only part of
 * the amount is a pending business decision (barridos.md / admin.md Pendientes).
 */
@Injectable()
export class ResolveOrder {
  constructor(
    @Inject(ADMIN_REPOSITORY) private readonly admin: AdminRepository,
    private readonly dispatch: DispatchPrintJob,
  ) {}

  async execute(access: AdminAccess, orderId: string, action: ResolutionAction): Promise<ResolveOrderResult> {
    const actor = adminActor(access.userId);
    if (action !== 'REPRINT') return this.admin.settle({ tenantId: access.tenantId, orderId, action, actor });

    const planned = await this.dispatch.planReprint({ tenantId: access.tenantId, orderId });
    if (!planned.ok) {
      return planned.reason === 'QUOTE_EXPIRED' ? { ok: false, reason: 'INVALID_ORDER_STATE' } : { ok: false, reason: planned.reason };
    }
    const result = await this.admin.reprint(planned.plan, actor);
    if (result.ok) this.dispatch.notify(planned.plan);
    return result;
  }
}
