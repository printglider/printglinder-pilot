import { Inject, Injectable } from '@nestjs/common';
import { newId } from '@selfprint/db';
import { impressionsFor, type ColorMode, type PaperSize, type PrintOptions } from '@selfprint/domain';
import { CLOCK, type Clock } from '../../../infrastructure/clock/clock.module.js';
import { AGENT_NOTIFIER, type AgentNotifier } from '../../agents/application/print-job.repository.port.js';
import { generateShortCode } from '../../orders/application/short-code.js';
import { adminActor, type AdminAccess } from './admin-identity.port.js';
import { SHOP_SETUP_REPOSITORY, type ShopSetupRepository } from './shop-setup.repository.port.js';
import { TEST_PAGE_PAGES, testPagePdf } from './test-page-pdf.js';
import { testPageRefusal, type TestPageRefusal } from './test-page-rules.js';
import { TEST_PAGE_REPOSITORY, TEST_PAGE_STORAGE, type TestPageRepository, type TestPageStorage } from './test-page.port.js';

/** A short code is random: on the rare clash with another order of the shop, try another one (as CreateOrder does). */
const SHORT_CODE_ATTEMPTS = 5;

export type PrintTestPageResult =
  | { readonly ok: true; readonly orderId: string; readonly shortCode: string }
  | { readonly ok: false; readonly reason: 'PRINTER_NOT_FOUND' | TestPageRefusal };

/**
 * Use case: a member of the shop prints a test page on one of its printers (D-149).
 * It checks what a customer's order needs, builds the page, stores it like a sanitized PDF and queues a job, so the
 * connector gets an ordinary job.dispatch and reports back as for any order. No quote and no payment: the order is
 * born QUEUED and marked isTest, and nothing about it can move money, because there is no payment to settle.
 */
@Injectable()
export class PrintTestPage {
  constructor(
    @Inject(SHOP_SETUP_REPOSITORY) private readonly setup: ShopSetupRepository,
    @Inject(TEST_PAGE_REPOSITORY) private readonly pages: TestPageRepository,
    @Inject(TEST_PAGE_STORAGE) private readonly storage: TestPageStorage,
    @Inject(AGENT_NOTIFIER) private readonly notifier: AgentNotifier,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async execute(
    access: AdminAccess,
    printerId: string,
    choice: { readonly paperSize: PaperSize; readonly colorMode: ColorMode },
  ): Promise<PrintTestPageResult> {
    // Read inside the caller's shop (RLS): another shop's printer is not found, never printed on.
    const printer = await this.setup.findPrinter(access.tenantId, printerId);
    if (!printer) return { ok: false, reason: 'PRINTER_NOT_FOUND' };
    const agentId = printer.agent?.id ?? null;
    const refusal = testPageRefusal({ ...printer, agentId }, choice);
    if (refusal) return { ok: false, reason: refusal };
    if (agentId === null) return { ok: false, reason: 'PRINTER_NOT_ACCEPTING_ORDERS' }; // refused above; tells TypeScript

    const options: PrintOptions = { ...choice, duplex: false, copies: 1 };
    const sentAt = this.clock.now();
    for (let attempt = 1; attempt <= SHORT_CODE_ATTEMPTS; attempt++) {
      const orderId = newId();
      const shortCode = generateShortCode();
      // The page prints its code, so each attempt has its own PDF. It is stored before the rows exist: the job never
      // points at a file that is not there.
      const pdf = testPagePdf({ printerName: printer.name, ...choice, shortCode, sentAt });
      const document = await this.storage.store(access.tenantId, orderId, pdf);
      const created = await this.pages.create({
        tenantId: access.tenantId,
        orderId,
        jobId: newId(),
        shortCode,
        printerId: printer.id,
        agentId,
        options,
        pageCount: TEST_PAGE_PAGES,
        expectedImpressions: impressionsFor(TEST_PAGE_PAGES, options),
        document,
        actor: adminActor(access.userId),
        at: sentAt,
      });
      if (created === 'CREATED') {
        this.notifier.jobsAvailable(agentId);
        return { ok: true, orderId, shortCode };
      }
    }
    throw new Error(`no free short code after ${SHORT_CODE_ATTEMPTS} attempts`);
  }
}
