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

/** What each role may do, said to the person who has it (D-115). */
export const ROLE_ACCESS_TEXT: Record<AdminRole, string> = {
  OWNER: 'Owner: you can change the setup. Staff can see everything and decide about orders.',
  STAFF: 'Staff: you can see everything and decide about orders. Only the owner changes the setup.',
};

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

/** The brands as select options, in the order of VENDOR_LABEL. */
export const VENDOR_OPTIONS = (Object.keys(VENDOR_LABEL) as Vendor[]).map((value) => ({ value, label: VENDOR_LABEL[value] }));

export const PAPER_SIZE_LABEL: Record<PaperSize, string> = { LETTER: 'Letter', LEGAL: 'Legal', TABLOID: 'Tabloid' };

/** The paper sizes in inches, width by height: for the price list and the paper drawn at true relative scale. */
export const PAPER_SIZE_INCHES: Record<PaperSize, { readonly width: number; readonly height: number }> = {
  LETTER: { width: 8.5, height: 11 },
  LEGAL: { width: 8.5, height: 14 },
  TABLOID: { width: 11, height: 17 },
};

export const paperSizeInches = (size: PaperSize) => `${PAPER_SIZE_INCHES[size].width} × ${PAPER_SIZE_INCHES[size].height} in`;

export const COLOR_MODE_LABEL: Record<ColorMode, string> = { BW: 'Black & white', COLOR: 'Color' };

/** The same, where space is short: price columns. */
export const COLOR_MODE_SHORT_LABEL: Record<ColorMode, string> = { BW: 'B&W', COLOR: 'Color' };

export const DISCOVERY_STATUS_LABEL: Record<DiscoveryStatus, string> = { PENDING: 'Searching', DONE: 'Done', EXPIRED: 'No answer' };

export const DISCOVERED_STATE_LABEL: Record<DiscoveredState, string> = {
  IDLE: 'Ready',
  PROCESSING: 'Busy',
  STOPPED: 'Stopped',
  UNKNOWN: 'Unknown',
};

export const SHOP_STATUS_LABEL: Record<ShopStatus, string> = { ONBOARDING: 'Setting up', ACTIVE: 'Active', SUSPENDED: 'Suspended' };
