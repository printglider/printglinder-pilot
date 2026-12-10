import type { Route } from 'next';

/**
 * The admin's pages (D-138). The shop goes in the path, like in the API (/admin/tenants/:tenantId, D-112): a link
 * to a page always says which shop, and switching shops is changing the URL. Ids are encoded: they may come from
 * the address bar.
 */
const id = encodeURIComponent;

export const shopPath = (tenantId: string) => `/shops/${id(tenantId)}` as Route;
export const orderPath = (tenantId: string, orderId: string) => `/shops/${id(tenantId)}/orders/${id(orderId)}` as Route;
export const historyPath = (tenantId: string) => `/shops/${id(tenantId)}/history` as Route;
export const locationsPath = (tenantId: string) => `/shops/${id(tenantId)}/locations` as Route;
/** One location on the Locations page: its section has the id `location-<id>`. */
export const locationPath = (tenantId: string, locationId: string) => `/shops/${id(tenantId)}/locations#location-${id(locationId)}` as Route;
export const printersPath = (tenantId: string) => `/shops/${id(tenantId)}/printers` as Route;
export const printerPath = (tenantId: string, printerId: string) => `/shops/${id(tenantId)}/printers/${id(printerId)}` as Route;
export const connectorsPath = (tenantId: string) => `/shops/${id(tenantId)}/connectors` as Route;
export const connectorPath = (tenantId: string, agentId: string) => `/shops/${id(tenantId)}/connectors/${id(agentId)}` as Route;
export const settingsPath = (tenantId: string) => `/shops/${id(tenantId)}/settings` as Route;
export const loginPath = (next?: string) => (next ? `/login?next=${encodeURIComponent(next)}` : '/login') as Route;
