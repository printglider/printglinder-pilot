/**
 * TanStack Query keys (D-136). They nest by shop, so invalidating `printers(t)` also refreshes each printer and
 * its QR, and nothing of one shop is ever served for another.
 */
export const queryKeys = {
  me: ['me'] as const,
  shop: (tenantId: string) => ['shops', tenantId, 'shop'] as const,
  attention: (tenantId: string) => ['shops', tenantId, 'attention'] as const,
  orders: (tenantId: string) => ['shops', tenantId, 'orders'] as const,
  order: (tenantId: string, orderId: string) => ['shops', tenantId, 'orders', orderId] as const,
  locations: (tenantId: string) => ['shops', tenantId, 'locations'] as const,
  printers: (tenantId: string) => ['shops', tenantId, 'printers'] as const,
  printer: (tenantId: string, printerId: string) => ['shops', tenantId, 'printers', printerId] as const,
  printerQr: (tenantId: string, printerId: string) => ['shops', tenantId, 'printers', printerId, 'qr'] as const,
  agents: (tenantId: string) => ['shops', tenantId, 'agents'] as const,
  discovery: (tenantId: string, agentId: string) => ['shops', tenantId, 'agents', agentId, 'discovery'] as const,
};
