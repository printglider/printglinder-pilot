import { Injectable } from '@nestjs/common';
import { Prisma, type TenantTx } from '@selfprint/db';
import { SystemDb, TenantDb } from '../../../infrastructure/database/database.module.js';
import { SETTLEMENT_TYPES } from '../../payments/infrastructure/settlement-outbox.js';
import type { AttentionItem, AttentionRepository, AttentionSummary } from '../application/attention-report.use-case.js';

@Injectable()
export class PrismaAttentionRepository implements AttentionRepository {
  constructor(
    private readonly systemDb: SystemDb,
    private readonly tenantDb: TenantDb,
  ) {}

  summarize(input: { tenantId?: string; authorizedBefore: Date; stuckBefore: Date; maxSettlementAttempts: number; sample: number }): Promise<AttentionSummary> {
    const { tenantId } = input;
    // Every shop (hourly report, D-108): SystemDb, read only, filtered by state and age.
    // One shop (admin, D-114): TenantDb (RLS), plus an explicit tenant filter that outbox_events, without RLS, needs.
    const only = (column: Prisma.Sql) => (tenantId ? Prisma.sql`AND ${column} = ${tenantId}::uuid` : Prisma.empty);
    const query = async (tx: TenantTx): Promise<AttentionSummary> => {
      /** `rows` selects (order_id, at): the count of all of them and the oldest `sample` order ids. */
      const item = async (rows: Prisma.Sql): Promise<AttentionItem> => {
        const found = await tx.$queryRaw<{ order_id: string; total: number }[]>`
          SELECT r.order_id::text AS order_id, (count(*) OVER ())::int AS total FROM (${rows}) r
          ORDER BY r.at LIMIT ${input.sample}`;
        return { count: found[0]?.total ?? 0, orderIds: found.map((f) => f.order_id) };
      };

      return {
        awaitingDecision: await item(Prisma.sql`
          SELECT o.id AS order_id, o.updated_at AS at FROM orders o
          WHERE o.status IN ('NEEDS_ATTENTION', 'PARTIAL') ${only(Prisma.sql`o.tenant_id`)}
            AND EXISTS (SELECT 1 FROM payments p WHERE p.order_id = o.id AND p.status = 'AUTHORIZED')`),
        authorizationsExpiring: await item(Prisma.sql`
          SELECT p.order_id, p.authorized_at AS at FROM payments p
          WHERE p.status = 'AUTHORIZED' AND p.authorized_at < ${input.authorizedBefore} ${only(Prisma.sql`p.tenant_id`)}`),
        settlementsFailed: await item(Prisma.sql`
          SELECT p.order_id, e.created_at AS at FROM outbox_events e JOIN payments p ON p.id = e.aggregate_id
          WHERE e.published_at IS NULL
            AND e.type IN (${Prisma.join(Object.values(SETTLEMENT_TYPES))})
            AND e.attempts >= ${input.maxSettlementAttempts} ${only(Prisma.sql`e.tenant_id`)}`),
        documentsStuck: await item(Prisma.sql`
          SELECT d.order_id, d.uploaded_at AS at FROM documents d JOIN orders o ON o.id = d.order_id
          WHERE o.status = 'PROCESSING' AND d.uploaded_at < ${input.stuckBefore} ${only(Prisma.sql`o.tenant_id`)}`),
        jobsUnacknowledged: await item(Prisma.sql`
          SELECT j.order_id, j.dispatched_at AS at FROM print_jobs j
          WHERE j.state = 'DISPATCHED' AND j.dispatched_at < ${input.stuckBefore} ${only(Prisma.sql`j.tenant_id`)}`),
      };
    };
    return tenantId ? this.tenantDb.run(tenantId, query) : this.systemDb.run(query);
  }
}
