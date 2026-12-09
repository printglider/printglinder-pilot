import type { DiscoveredPrinterResponse } from '@selfprint/api-contract';
import { Badge } from '@/components/ui/badge';
import { DISCOVERED_STATE_LABEL } from '@/lib/labels';

/**
 * What a device found on the shop's network says about itself (AGENTS.md §6 step 4). Name, model and host come from
 * the LAN: untrusted text. They go in as React text children, which escapes them; never as HTML (D-144).
 * No hooks, so the escaping is tested with a server render.
 */
export function DiscoveredDevice({ device }: { device: DiscoveredPrinterResponse }) {
  return (
    <div className="grid min-w-0 gap-1">
      <span className="font-medium break-words">{device.name || 'Unnamed printer'}</span>
      {device.makeAndModel ? <span className="text-muted-foreground text-xs break-words">{device.makeAndModel}</span> : null}
      <span className="text-muted-foreground font-mono text-xs break-all">{device.host}</span>
    </div>
  );
}

/** Ready/busy/stopped, colour, two-sided and PDF, as far as the device told. Unknown (null) shows nothing. */
export function DiscoveredDeviceFeatures({ device }: { device: DiscoveredPrinterResponse }) {
  return (
    <span className="flex flex-wrap gap-1">
      <Badge variant={device.state === 'STOPPED' ? 'warning' : 'outline'}>{DISCOVERED_STATE_LABEL[device.state]}</Badge>
      {device.color === true ? <Badge variant="outline">Color</Badge> : null}
      {device.color === false ? <Badge variant="outline">Black & white only</Badge> : null}
      {device.duplex === true ? <Badge variant="outline">Two-sided</Badge> : null}
      {device.acceptsPdf === false ? <Badge variant="destructive">No PDF</Badge> : null}
    </span>
  );
}
