import type { DiscoveredPrinterResponse, PrinterDiscoveryResponse } from '@selfprint/api-contract';
import { describe, expect, it } from 'vitest';
import { addressCheck, addressHost, addressParts, buildIppUri, checkHost, checkPort, ipTarget, isAtAddress } from './printer-address';

const device = (uri: string): DiscoveredPrinterResponse => ({
  uri,
  deviceUuid: null,
  name: 'Front desk',
  makeAndModel: null,
  host: new URL(uri).hostname,
  state: 'IDLE',
  acceptsPdf: true,
  color: null,
  duplex: null,
  linkedPrinter: null,
});

const search = (part: Partial<Pick<PrinterDiscoveryResponse, 'status' | 'printers' | 'unreachable'>>) => ({
  status: 'DONE' as const,
  printers: [],
  unreachable: [],
  ...part,
});

describe('checkHost', () => {
  it('takes an IP address, a printer name or an IPv6 address in brackets', () => {
    expect(checkHost(' 192.168.1.80 ')).toEqual({ ok: true, value: '192.168.1.80' });
    expect(checkHost('BRN3C2AF4.local')).toEqual({ ok: true, value: 'BRN3C2AF4.local' });
    expect(checkHost('[fe80::1]')).toEqual({ ok: true, value: '[fe80::1]' });
  });

  it('says what to change when it is more than an address', () => {
    expect(checkHost('')).toMatchObject({ ok: false, field: 'host' });
    expect(checkHost('ipp://192.168.1.80/ipp/print')).toMatchObject({ ok: false, message: 'Type only the address, like 192.168.1.80.' });
    expect(checkHost('192.168.1.80/ipp')).toMatchObject({ ok: false, message: 'Type only the address, like 192.168.1.80.' });
    expect(checkHost('192.168.1.80:631')).toMatchObject({ ok: false, message: 'Put the port in its own box.' });
    expect(checkHost('my printer')).toMatchObject({ ok: false, field: 'host' });
  });
});

describe('checkPort', () => {
  it('takes 1 to 65535, and nothing where it is optional', () => {
    expect(checkPort('631', { optional: false })).toEqual({ ok: true, value: '631' });
    expect(checkPort(' 08631 ', { optional: false })).toEqual({ ok: true, value: '8631' });
    expect(checkPort('', { optional: true })).toEqual({ ok: true, value: '' });
  });

  it('refuses the rest', () => {
    expect(checkPort('', { optional: false })).toMatchObject({ ok: false, field: 'port' });
    expect(checkPort('0', { optional: true })).toMatchObject({ ok: false, field: 'port' });
    expect(checkPort('65536', { optional: true })).toMatchObject({ ok: false, field: 'port' });
    expect(checkPort('63a', { optional: true })).toMatchObject({ ok: false, field: 'port' });
  });
});

describe('ipTarget ("By IP")', () => {
  it('is the address alone, or with its port', () => {
    expect(ipTarget('192.168.1.80', '')).toEqual({ ok: true, value: '192.168.1.80' });
    expect(ipTarget('192.168.1.80', '8631')).toEqual({ ok: true, value: '192.168.1.80:8631' });
  });

  it('passes on what is wrong with the host or the port', () => {
    expect(ipTarget('', '631')).toMatchObject({ ok: false, field: 'host' });
    expect(ipTarget('192.168.1.80', '99999')).toMatchObject({ ok: false, field: 'port' });
  });
});

describe('buildIppUri ("Full address")', () => {
  it('puts the parts together, adding the first slash of the path', () => {
    expect(buildIppUri({ scheme: 'ipp', host: '192.168.1.80', port: '631', path: '/ipp/print' })).toEqual({
      ok: true,
      value: 'ipp://192.168.1.80:631/ipp/print',
    });
    expect(buildIppUri({ scheme: 'ipps', host: 'printer.local', port: '443', path: 'ipp/print' })).toEqual({
      ok: true,
      value: 'ipps://printer.local:443/ipp/print',
    });
    expect(buildIppUri({ scheme: 'ipp', host: '10.0.0.9', port: '631', path: '' })).toEqual({ ok: true, value: 'ipp://10.0.0.9:631/' });
  });

  it('refuses a port that is missing and a path with spaces', () => {
    expect(buildIppUri({ scheme: 'ipp', host: '192.168.1.80', port: '', path: '/ipp/print' })).toMatchObject({ ok: false, field: 'port' });
    expect(buildIppUri({ scheme: 'ipp', host: '192.168.1.80', port: '631', path: '/ipp print' })).toMatchObject({ ok: false, field: 'path' });
  });
});

describe('addressParts and addressHost', () => {
  it('split a saved address to fill the form in again', () => {
    expect(addressParts('ipps://printer.local:443/ipp/print')).toEqual({ scheme: 'ipps', host: 'printer.local', port: '443', path: '/ipp/print' });
    expect(addressParts('ipp://192.168.1.80/ipp')).toEqual({ scheme: 'ipp', host: '192.168.1.80', port: '631', path: '/ipp' });
    expect(addressParts('http://192.168.1.80/')).toBeNull();
    expect(addressParts(null)).toBeNull();
  });

  it('show the host, and the port only when it is not 631', () => {
    expect(addressHost('ipp://192.168.1.80:631/ipp/print')).toBe('192.168.1.80');
    expect(addressHost('ipps://printer.local:443/ipp/print')).toBe('printer.local:443');
    expect(addressHost(null)).toBeNull();
  });
});

describe('isAtAddress', () => {
  it('matches the same address, or the same host and the port typed', () => {
    expect(isAtAddress(device('ipp://192.168.1.80:631/ipp/print'), 'ipp://192.168.1.80:631/ipp/print')).toBe(true);
    expect(isAtAddress(device('ipp://192.168.1.80:631/ipp'), '192.168.1.80')).toBe(true);
    expect(isAtAddress(device('ipp://192.168.1.80/ipp/print'), '192.168.1.80:631')).toBe(true);
    expect(isAtAddress(device('ipp://PRINTER.local:631/ipp/print'), 'printer.local')).toBe(true);
  });

  it('does not match another host or another port', () => {
    expect(isAtAddress(device('ipp://192.168.1.81:631/ipp/print'), '192.168.1.80')).toBe(false);
    expect(isAtAddress(device('ipp://192.168.1.80:8631/ipp/print'), '192.168.1.80:631')).toBe(false);
    expect(isAtAddress(device('ipps://192.168.1.80:443/ipp/print'), 'ipp://192.168.1.80:631/ipp/print')).toBe(false);
  });
});

describe('addressCheck (PROTOCOL.md §8)', () => {
  const target = '192.168.1.80';
  it('follows the search until it ends', () => {
    expect(addressCheck(search({ status: 'PENDING' }), target)).toEqual({ state: 'checking' });
    expect(addressCheck(search({ status: 'EXPIRED' }), target)).toEqual({ state: 'expired' });
  });

  it('says no answer when the connector sends the address back as unreachable', () => {
    expect(addressCheck(search({ unreachable: [target], printers: [device('ipp://192.168.1.90/ipp/print')] }), target)).toEqual({ state: 'no-answer' });
    expect(addressCheck(search({}), target)).toEqual({ state: 'no-answer' });
  });

  it('gives the printers at that address, or every printer when it was listed under another one', () => {
    const here = device('ipp://192.168.1.80:631/ipp/print');
    const other = device('ipps://brn.local:443/ipp/print');
    expect(addressCheck(search({ printers: [other, here] }), target)).toEqual({ state: 'found', devices: [here] });
    expect(addressCheck(search({ printers: [other] }), target)).toEqual({ state: 'elsewhere', devices: [other] });
  });
});
