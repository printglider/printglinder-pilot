import type {
  AdminOrderResponse,
  AdminRole,
  AgentStatus,
  DiscoveryStatus,
  OrderStatus,
  PaymentStatus,
  PrinterDiscoveryResponse,
  PrinterResponse,
  PrinterStatus,
  ShopResponse,
} from '@selfprint/api-contract';
import type { ColorMode, PaperSize } from '@selfprint/domain';

/**
 * How the contract's enums read on screen. `Record<Enum, string>`: a value added to the contract without a label
 * here fails the typecheck, so nothing shows as a raw code.
 */

type JobState = AdminOrderResponse['jobs'][number]['state'];
type Vendor = PrinterResponse['vendor'];
type DiscoveredState = PrinterDiscoveryResponse['printers'][number]['state'];
type ShopStatus = ShopResponse['status'];

export const ROLE_LABEL: Record<AdminRole, string> = { OWNER: 'Owner', STAFF: 'Staff' };

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  DRAFT: 'Started',
  PROCESSING: 'Checking file',
  READY: 'Choosing options',
  REJECTED: 'File rejected',
  QUOTED: 'Waiting for payment',
  EXPIRED: 'Expired',
  QUEUED: 'Queued',
  PRINTING: 'Printing',
  COMPLETED: 'Completed',
  PARTIAL: 'Partly printed',
  NEEDS_ATTENTION: 'Needs attention',
  CANCELLED: 'Cancelled',
};

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  PENDING: 'Pending',
  AUTHORIZED: 'On hold',
  CAPTURED: 'Charged',
  VOIDED: 'Released',
  FAILED: 'Failed',
  PARTIALLY_REFUNDED: 'Partly refunded',
  REFUNDED: 'Refunded',
};

export const JOB_STATE_LABEL: Record<JobState, string> = {
  DISPATCHED: 'Sent',
  RECEIVED: 'Received',
  DOWNLOADING: 'Downloading',
  SUBMITTED: 'Submitted',
  PRINTING: 'Printing',
  DONE: 'Done',
  FAILED: 'Failed',
  UNKNOWN: 'Unknown',
  REJECTED: 'Rejected',
};

export const PRINTER_STATUS_LABEL: Record<PrinterStatus, string> = { ONLINE: 'Online', OFFLINE: 'Offline', ERROR: 'Error' };

export const AGENT_STATUS_LABEL: Record<AgentStatus, string> = {
  WAITING_FOR_PAIRING: 'Waiting for pairing',
  PAIRING_EXPIRED: 'Pairing code expired',
  PAIRED: 'Paired',
  REVOKED: 'Revoked',
};

export const VENDOR_LABEL: Record<Vendor, string> = { KYOCERA: 'Kyocera', KONICA_MINOLTA: 'Konica Minolta', OTHER: 'Other' };

export const PAPER_SIZE_LABEL: Record<PaperSize, string> = { LETTER: 'Letter', LEGAL: 'Legal', TABLOID: 'Tabloid' };

export const COLOR_MODE_LABEL: Record<ColorMode, string> = { BW: 'Black & white', COLOR: 'Color' };

export const DISCOVERY_STATUS_LABEL: Record<DiscoveryStatus, string> = { PENDING: 'Searching', DONE: 'Done', EXPIRED: 'No answer' };

export const DISCOVERED_STATE_LABEL: Record<DiscoveredState, string> = {
  IDLE: 'Ready',
  PROCESSING: 'Busy',
  STOPPED: 'Stopped',
  UNKNOWN: 'Unknown',
};

export const SHOP_STATUS_LABEL: Record<ShopStatus, string> = { ONBOARDING: 'Setting up', ACTIVE: 'Active', SUSPENDED: 'Suspended' };
