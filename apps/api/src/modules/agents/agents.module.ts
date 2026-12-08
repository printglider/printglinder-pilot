import { Module } from '@nestjs/common';
import { OrdersModule } from '../orders/orders.module.js';
import { AGENT_REPOSITORY } from './application/agent.repository.port.js';
import { DispatchPrintJob } from './application/dispatch-print-job.use-case.js';
import { PairAgent } from './application/pair-agent.use-case.js';
import { AGENT_NOTIFIER, JOB_DOCUMENT_URLS, PRINT_JOB_REPOSITORY } from './application/print-job.repository.port.js';
import { RecordJobEvent } from './application/record-job-event.use-case.js';
import { AgentPairingController } from './http/agent-pairing.controller.js';
import { DevPaymentController } from './http/dev-payment.controller.js';
import { PrismaAgentRepository } from './infrastructure/prisma-agent.repository.js';
import { PrismaPrintJobRepository } from './infrastructure/prisma-print-job.repository.js';
import { S3JobDocumentUrls } from './infrastructure/s3-job-document-urls.js';
import { WsAgentGateway } from './infrastructure/ws-agent-gateway.js';

/**
 * Edge Connectors (block 3): pairing, the WebSocket gateway, sending print jobs and recording their outcome.
 * Spec: packages/edge-protocol/PROTOCOL.md. Decisions: docs/decisiones/gateway-conector.md.
 */
@Module({
  imports: [OrdersModule], // OrderAccessGuard for the development payment endpoint
  controllers: [AgentPairingController, DevPaymentController],
  providers: [
    PairAgent,
    DispatchPrintJob,
    RecordJobEvent,
    WsAgentGateway,
    { provide: AGENT_NOTIFIER, useExisting: WsAgentGateway },
    { provide: AGENT_REPOSITORY, useClass: PrismaAgentRepository },
    { provide: PRINT_JOB_REPOSITORY, useClass: PrismaPrintJobRepository },
    { provide: JOB_DOCUMENT_URLS, useClass: S3JobDocumentUrls },
  ],
  exports: [DispatchPrintJob], // block 4: the payment flow queues the order once the payment is authorized
})
export class AgentsModule {}
