/**
 * Object keys (paths inside a bucket). One place, because the API writes some and the doc-worker
 * others, and both must agree (D-080).
 *
 * Every key starts with the tenant: a bucket policy or a cleanup job can act on one shop at a time,
 * and a key alone tells you whose file it is. Keys contain only UUIDs we generated, never the
 * customer's filename, so nothing the customer types ends up in a path.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function orderPrefix(tenantId: string, orderId: string): string {
  if (!UUID.test(tenantId) || !UUID.test(orderId)) throw new Error('tenantId and orderId must be UUIDs');
  return `tenants/${tenantId}/orders/${orderId}`;
}

/** The file exactly as the customer uploaded it (quarantine bucket). */
export function originalKey(tenantId: string, orderId: string): string {
  return `${orderPrefix(tenantId, orderId)}/original`;
}

/** The sanitized PDF that will be printed (clean bucket). */
export function cleanPdfKey(tenantId: string, orderId: string): string {
  return `${orderPrefix(tenantId, orderId)}/document.pdf`;
}

/** PNG preview of one page, counted from 1 (clean bucket). */
export function previewKey(tenantId: string, orderId: string, page: number): string {
  if (!Number.isInteger(page) || page < 1) throw new Error(`page must be an integer >= 1, got ${page}`);
  return `${orderPrefix(tenantId, orderId)}/preview-${page}.png`;
}
