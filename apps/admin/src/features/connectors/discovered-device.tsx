import type { DiscoveredPrinterResponse } from '@selfprint/api-contract';
import type { ReactNode } from 'react';
import { DISCOVERED_STATE_LABEL } from '@/lib/labels';
import { cn } from '@/lib/utils';

/**
 * What a device found on the shop's network says about itself (AGENTS.md §6 step 4). Name, model and host come from
 * the LAN: untrusted text. They go in as React text children, which escapes them; never as HTML (D-144).
 * No hooks, so the escaping is tested with a server render.
 */
export function DiscoveredDevice({ device }: { device: DiscoveredPrinterResponse }) {
  return (
    <span className="grid min-w-0 gap-0.5">
      <span className="font-semibold break-words">{device.name || 'Unnamed printer'}</span>
      {device.makeAndModel ? <span className="text-ink-soft text-[13px] break-words">{device.makeAndModel}</span> : null}
      <span className="text-muted-foreground font-mono text-xs break-all">{device.host}</span>
    </span>
  );
}

function Chip({ children, warn = false }: { children: ReactNode; warn?: boolean }) {
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', warn ? 'bg-[#fdf1dc] text-warning-foreground' : 'bg-secondary text-ink-soft')}>
      {children}
    </span>
  );
}

/** Ready/busy/stopped, color, two-sided and PDF, as far as the device told. Unknown (null) shows nothing. */
export function DiscoveredDeviceFeatures({ device }: { device: DiscoveredPrinterResponse }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      <Chip warn={device.state === 'STOPPED'}>{DISCOVERED_STATE_LABEL[device.state]}</Chip>
      {device.color === true ? <Chip>Color</Chip> : null}
      {device.color === false ? <Chip>Black and white only</Chip> : null}
      {device.duplex === true ? <Chip>Two-sided</Chip> : null}
      {device.acceptsPdf === true ? <Chip>Takes PDF</Chip> : null}
      {device.acceptsPdf === false ? <Chip warn>No PDF</Chip> : null}
    </span>
  );
}
