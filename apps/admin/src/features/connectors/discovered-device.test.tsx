import type { DiscoveredPrinterResponse } from '@selfprint/api-contract';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DiscoveredDevice, DiscoveredDeviceFeatures } from './discovered-device';

const device: DiscoveredPrinterResponse = {
  uri: 'ipp://192.168.1.50:631/ipp/print',
  deviceUuid: 'urn:uuid:0000',
  name: 'Front desk',
  makeAndModel: 'Kyocera TASKalfa',
  host: '192.168.1.50',
  state: 'IDLE',
  acceptsPdf: true,
  color: true,
  duplex: true,
  linkedPrinter: null,
};

describe('DiscoveredDevice', () => {
  it('shows what the LAN says as text, never as HTML', () => {
    const hostile = {
      ...device,
      name: '<img src=x onerror="alert(1)">',
      makeAndModel: '<script>alert(2)</script>',
      host: '"><b>host</b>',
    };

    const html = renderToStaticMarkup(<DiscoveredDevice device={hostile} />);

    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(html).toContain('&lt;script&gt;alert(2)&lt;/script&gt;');
  });

  it('names a device that reports no name', () => {
    expect(renderToStaticMarkup(<DiscoveredDevice device={{ ...device, name: '' }} />)).toContain('Unnamed printer');
  });
});

describe('DiscoveredDeviceFeatures', () => {
  it('shows only what the device told', () => {
    const html = renderToStaticMarkup(<DiscoveredDeviceFeatures device={{ ...device, color: null, duplex: null, acceptsPdf: null }} />);
    expect(html).toContain('Ready');
    expect(html).not.toContain('Color');
    expect(html).not.toContain('Two-sided');
    expect(html).not.toContain('No PDF');
  });

  it('warns when the device takes no PDF', () => {
    expect(renderToStaticMarkup(<DiscoveredDeviceFeatures device={{ ...device, acceptsPdf: false }} />)).toContain('No PDF');
  });
});
