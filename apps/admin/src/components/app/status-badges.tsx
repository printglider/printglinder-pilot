import type { AgentStatus, OrderStatus, PaymentStatus, PrinterStatus } from '@selfprint/api-contract';
import { Badge } from '@/components/ui/badge';
import { AGENT_STATUS_LABEL, ORDER_STATUS_LABEL, PAYMENT_STATUS_LABEL, PRINTER_STATUS_LABEL } from '@/lib/labels';

type Variant = 'default' | 'secondary' | 'destructive' | 'warning' | 'success' | 'outline';

const ORDER_VARIANT: Record<OrderStatus, Variant> = {
  DRAFT: 'outline',
  PROCESSING: 'outline',
  READY: 'outline',
  QUOTED: 'outline',
  QUEUED: 'outline',
  PRINTING: 'outline',
  NEEDS_ATTENTION: 'destructive',
  PARTIAL: 'warning',
  COMPLETED: 'success',
  REJECTED: 'secondary',
  EXPIRED: 'secondary',
  CANCELLED: 'secondary',
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return <Badge variant={ORDER_VARIANT[status]}>{ORDER_STATUS_LABEL[status]}</Badge>;
}

const PAYMENT_VARIANT: Record<PaymentStatus, Variant> = {
  PENDING: 'outline',
  AUTHORIZED: 'warning',
  CAPTURED: 'success',
  VOIDED: 'secondary',
  FAILED: 'destructive',
  PARTIALLY_REFUNDED: 'secondary',
  REFUNDED: 'secondary',
};

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  return <Badge variant={PAYMENT_VARIANT[status]}>{PAYMENT_STATUS_LABEL[status]}</Badge>;
}

const PRINTER_VARIANT: Record<PrinterStatus, Variant> = { ONLINE: 'success', OFFLINE: 'secondary', ERROR: 'destructive' };

export function PrinterStatusBadge({ status }: { status: PrinterStatus }) {
  return <Badge variant={PRINTER_VARIANT[status]}>{PRINTER_STATUS_LABEL[status]}</Badge>;
}

const AGENT_VARIANT: Record<AgentStatus, Variant> = {
  WAITING_FOR_PAIRING: 'warning',
  PAIRING_EXPIRED: 'secondary',
  PAIRED: 'outline',
  REVOKED: 'destructive',
};

export function AgentStatusBadge({ status }: { status: AgentStatus }) {
  return <Badge variant={AGENT_VARIANT[status]}>{AGENT_STATUS_LABEL[status]}</Badge>;
}

export function OnlineBadge({ online }: { online: boolean }) {
  return <Badge variant={online ? 'success' : 'secondary'}>{online ? 'Online' : 'Offline'}</Badge>;
}
