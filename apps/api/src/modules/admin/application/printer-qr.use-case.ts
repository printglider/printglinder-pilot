import { Inject, Injectable } from '@nestjs/common';
import { signQrToken, type QrKeyring } from '@selfprint/qr-token';
import { ENV, type Env } from '../../../config/env.js';
import { QR_KEYRING } from '../../../infrastructure/security/qr.module.js';
import type { AdminAccess } from './admin-identity.port.js';
import { SHOP_SETUP_REPOSITORY, type ShopSetupRepository } from './shop-setup.repository.port.js';

/** What the admin needs to print a sticker: the URL goes inside the QR image, which the admin draws (D-119). */
export interface PrinterQr {
  readonly printerId: string;
  readonly qrVersion: number;
  readonly token: string;
  /** `<CHECKOUT_BASE_URL>/q/<token>`: the checkout, never the API (docs/flujo.md, step 1). */
  readonly url: string;
}

/** The token stores qrVersion in 16 bits (D-040). */
const MAX_QR_VERSION = 0xffff;

/**
 * The QR of a printer (D-119). Signing is deterministic: asking again gives the same token until it is reissued,
 * so reprinting a lost sticker does not invalidate the others. Reissuing bumps qr_version, and every sticker
 * printed so far answers QR_REVOKED (D-042).
 */
@Injectable()
export class PrinterQrCodes {
  constructor(
    @Inject(SHOP_SETUP_REPOSITORY) private readonly setup: ShopSetupRepository,
    @Inject(QR_KEYRING) private readonly keyring: QrKeyring,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async current(access: AdminAccess, printerId: string): Promise<PrinterQr | null> {
    const qrVersion = await this.setup.findQrVersion(access.tenantId, printerId);
    return qrVersion === null ? null : this.build(access.tenantId, printerId, qrVersion);
  }

  async reissue(
    access: AdminAccess,
    printerId: string,
  ): Promise<{ ok: true; qr: PrinterQr } | { ok: false; reason: 'PRINTER_NOT_FOUND' | 'QR_VERSION_EXHAUSTED' }> {
    const bumped = await this.setup.bumpQrVersion(access.tenantId, printerId, MAX_QR_VERSION);
    return bumped.ok ? { ok: true, qr: this.build(access.tenantId, printerId, bumped.qrVersion) } : bumped;
  }

  private build(tenantId: string, printerId: string, qrVersion: number): PrinterQr {
    const token = signQrToken({ printerId, tenantId, qrVersion }, this.keyring);
    return { printerId, qrVersion, token, url: `${this.env.CHECKOUT_BASE_URL}/q/${token}` };
  }
}
