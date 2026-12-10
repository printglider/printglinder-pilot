import type {
  AdminMeResponse,
  AdminOrderResponse,
  AgentResponse,
  AttentionResponse,
  LocationResponse,
  PairingCodeResponse,
  PrinterDiscoveryResponse,
  PrinterQrResponse,
  PrinterResponse,
  RevokeAgentResponse,
  ShopResponse,
} from '@selfprint/api-contract';
import type { AttentionItem, AttentionSummary } from '../../sweeps/application/attention-report.use-case.js';
import type { AdminRole } from '../application/admin-identity.port.js';
import type { AdminOrderDetail, AdminUser } from '../application/admin.repository.port.js';
import type { DiscoveryView } from '../application/discover-printers.use-case.js';
import type { AdminAgent, IssuedPairingCode, RevokeResult } from '../application/manage-agents.use-case.js';
import type { PrinterQr } from '../application/printer-qr.use-case.js';
import type { ShopLocation, ShopPrinter, ShopProfile } from '../application/shop-setup.repository.port.js';

/**
 * From the use cases' types to the admin's contract (@selfprint/api-contract, D-122). Each response is a fresh
 * object literal: TypeScript rejects a field the contract does not have, and every Date becomes an ISO string.
 * The use cases keep their own types (D-049): they do not know HTTP.
 */

const iso = (date: Date) => date.toISOString();
const isoOrNull = (date: Date | null) => (date ? date.toISOString() : null);
const ref = (r: { readonly id: string; readonly name: string }) => ({ id: r.id, name: r.name });

export function presentMe(user: AdminUser, tenants: readonly { tenantId: string; tenantName: string; role: AdminRole }[]): AdminMeResponse {
  return { user: { id: user.id, email: user.email }, tenants: tenants.map((t) => ({ id: t.tenantId, name: t.tenantName, role: t.role })) };
}

const item = (i: AttentionItem) => ({ count: i.count, orderIds: [...i.orderIds] });

export function presentAttention(s: AttentionSummary): AttentionResponse {
  return {
    awaitingDecision: item(s.awaitingDecision),
    authorizationsExpiring: item(s.authorizationsExpiring),
    settlementsFailed: item(s.settlementsFailed),
    documentsStuck: item(s.documentsStuck),
    jobsUnacknowledged: item(s.jobsUnacknowledged),
  };
}

export function presentOrder(d: AdminOrderDetail): AdminOrderResponse {
  return {
    id: d.id,
    shortCode: d.shortCode,
    status: d.status,
    totalCents: d.totalCents,
    impressions: d.impressions,
    printer: ref(d.printer),
    createdAt: iso(d.createdAt),
    isTest: d.isTest,
    payment: d.payment && {
      status: d.payment.status,
      amountCents: d.payment.amountCents,
      authorizedAt: isoOrNull(d.payment.authorizedAt),
      settling: d.payment.settling,
    },
    jobs: d.jobs.map((j) => ({
      attempt: j.attempt,
      state: j.state,
      expectedImpressions: j.expectedImpressions,
      impressionsCompleted: j.impressionsCompleted,
      errorCode: j.errorCode,
      dispatchedAt: iso(j.dispatchedAt),
    })),
    history: d.history.map((h) => ({ from: h.from, to: h.to, actor: h.actor, reason: h.reason, at: iso(h.at) })),
  };
}

export function presentShop(s: ShopProfile): ShopResponse {
  return { id: s.id, name: s.name, status: s.status, notificationEmail: s.notificationEmail, plan: { code: s.plan.code, name: s.plan.name } };
}

export function presentLocation(l: ShopLocation): LocationResponse {
  return {
    id: l.id,
    name: l.name,
    address: l.address,
    city: l.city,
    state: l.state,
    zip: l.zip,
    county: l.county,
    timezone: l.timezone,
    createdAt: iso(l.createdAt),
  };
}

export function presentPrinter(p: ShopPrinter): PrinterResponse {
  return {
    id: p.id,
    name: p.name,
    vendor: p.vendor,
    model: p.model,
    ippUri: p.ippUri,
    deviceUuid: p.deviceUuid,
    linked: p.agent !== null && p.ippUri !== null,
    enabled: p.enabled,
    status: p.status,
    statusReasons: [...p.statusReasons],
    statusChangedAt: isoOrNull(p.statusChangedAt),
    location: ref(p.location),
    agent: p.agent && ref(p.agent),
    qrVersion: p.qrVersion,
    minimumOrderCents: p.minimumOrderCents,
    maxPages: p.maxPages,
    maxCopies: p.maxCopies,
    prices: p.prices.map((price) => ({ paperSize: price.paperSize, colorMode: price.colorMode, perImpressionCents: price.perImpressionCents })),
    createdAt: iso(p.createdAt),
    updatedAt: iso(p.updatedAt),
  };
}

export function presentQr(qr: PrinterQr): PrinterQrResponse {
  return { printerId: qr.printerId, qrVersion: qr.qrVersion, token: qr.token, url: qr.url };
}

export function presentAgent(a: AdminAgent): AgentResponse {
  return {
    id: a.id,
    name: a.name,
    location: ref(a.location),
    status: a.status,
    pairingExpiresAt: isoOrNull(a.pairingExpiresAt),
    agentVersion: a.agentVersion,
    lastSeenAt: isoOrNull(a.lastSeenAt),
    revokedAt: isoOrNull(a.revokedAt),
    online: a.online,
    printers: a.printers.map(ref),
    createdAt: iso(a.createdAt),
  };
}

export function presentDiscovery(d: DiscoveryView): PrinterDiscoveryResponse {
  return {
    discoveryId: d.discoveryId,
    agentId: d.agentId,
    status: d.status,
    probe: [...d.probe],
    requestedAt: iso(d.requestedAt),
    deliveredAt: isoOrNull(d.deliveredAt),
    discoveredAt: isoOrNull(d.discoveredAt),
    expiresAt: iso(d.expiresAt),
    printers: d.printers.map((p) => ({
      uri: p.uri,
      deviceUuid: p.deviceUuid,
      name: p.name,
      makeAndModel: p.makeAndModel,
      host: p.host,
      state: p.state,
      acceptsPdf: p.acceptsPdf,
      color: p.color,
      duplex: p.duplex,
      linkedPrinter: p.linkedPrinter && ref(p.linkedPrinter),
    })),
    unreachable: [...d.unreachable],
  };
}

export function presentPairingCode(c: IssuedPairingCode): PairingCodeResponse {
  return { agentId: c.agentId, pairingCode: c.pairingCode, expiresAt: iso(c.expiresAt) };
}

export function presentRevocation(r: Extract<RevokeResult, { ok: true }>): RevokeAgentResponse {
  return { agentId: r.agentId, revokedAt: iso(r.revokedAt), detachedPrinters: r.detachedPrinters, unfinishedJobs: r.unfinishedJobs };
}
