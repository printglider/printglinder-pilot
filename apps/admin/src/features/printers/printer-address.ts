import {
  PrinterDiscoveryBody,
  PrinterPatchBody,
  type DiscoveredPrinterResponse,
  type PrinterDiscoveryResponse,
} from '@selfprint/api-contract';

/**
 * A printer's address on the shop's network, the way the connector prints to it: IPP only, as `ipp://` or `ipps://`
 * (PROTOCOL.md §8). Raw port 9100, LPD and print queues are not part of the protocol (D-153). Every check here ends
 * in the contract's own schemas, so the admin never accepts an address the API would refuse.
 */
export const IPP_SCHEMES = ['ipp', 'ipps'] as const;
export type IppScheme = (typeof IPP_SCHEMES)[number];

export const IPP_SCHEME_LABEL: Record<IppScheme, string> = { ipp: 'IPP', ipps: 'IPPS (encrypted)' };

/** IPP's own port for both schemes, and the path the connector tries first for a bare address (PROTOCOL.md §8). */
export const IPP_DEFAULTS = { scheme: 'ipp', port: '631', path: '/ipp/print' } as const satisfies {
  scheme: IppScheme;
  port: string;
  path: string;
};

const PORT_MAX = 65_535;

/** "Full address" as typed: the scheme, the printer's IP address or name, the port and the path. */
export interface AddressParts {
  readonly scheme: IppScheme;
  readonly host: string;
  readonly port: string;
  readonly path: string;
}

export type AddressField = 'host' | 'port' | 'path';
export type AddressResult = { ok: true; value: string } | { ok: false; field: AddressField; message: string };

const fail = (field: AddressField, message: string): AddressResult => ({ ok: false, field, message });
const isUri = (text: string) => /^ipps?:\/\//i.test(text);
/** A port typed after the host, outside the brackets of an IPv6 address: "192.168.1.80:631". */
const hasPort = (host: string) => /:\d+$/.test(host) && !/^\[[^\]]*\]$/.test(host);
/** The contract's rule for a typed address (ProbeTarget): an IP address, a host name or an ipp:// URI. */
const isProbeTarget = (text: string) => PrinterDiscoveryBody.safeParse({ probe: [text] }).success;

/** The printer's IP address or host name alone: no scheme, no port, no path. */
export function checkHost(text: string): AddressResult {
  const host = text.trim();
  if (host === '') return fail('host', "Type the printer's IP address or name.");
  if (isUri(host) || host.includes('/')) return fail('host', 'Type only the address, like 192.168.1.80.');
  if (hasPort(host)) return fail('host', 'Put the port in its own box.');
  if (!isProbeTarget(host)) return fail('host', `“${host}” isn't an IP address or a printer name.`);
  return { ok: true, value: host };
}

/** A port from 1 to 65535. Empty is fine where the port is optional: the connector then tries IPP's own (631). */
export function checkPort(text: string, { optional }: { optional: boolean }): AddressResult {
  const port = text.trim();
  if (port === '') return optional ? { ok: true, value: '' } : fail('port', `Type the port. Most printers use ${IPP_DEFAULTS.port}.`);
  const number = /^\d{1,5}$/.test(port) ? Number(port) : NaN;
  if (!(number >= 1 && number <= PORT_MAX)) return fail('port', `A port is a number from 1 to ${PORT_MAX}.`);
  return { ok: true, value: String(number) };
}

/** "By IP": the address to check, with its port when one was typed ("192.168.1.80" or "192.168.1.80:8631"). */
export function ipTarget(host: string, port: string): AddressResult {
  const checkedHost = checkHost(host);
  if (!checkedHost.ok) return checkedHost;
  const checkedPort = checkPort(port, { optional: true });
  if (!checkedPort.ok) return checkedPort;
  const target = checkedPort.value === '' ? checkedHost.value : `${checkedHost.value}:${checkedPort.value}`;
  return isProbeTarget(target) ? { ok: true, value: target } : fail('host', "This address isn't valid.");
}

/** "Full address": the URI the connector will print to, accepted by the contract both as a printer's ippUri and as a check. */
export function buildIppUri(parts: AddressParts): AddressResult {
  const host = checkHost(parts.host);
  if (!host.ok) return host;
  const port = checkPort(parts.port, { optional: false });
  if (!port.ok) return port;
  const typedPath = parts.path.trim();
  const path = typedPath === '' ? '/' : typedPath.startsWith('/') ? typedPath : `/${typedPath}`;
  const uri = `${parts.scheme}://${host.value}:${port.value}${path}`;
  const valid = PrinterPatchBody.safeParse({ ippUri: uri }).success && isProbeTarget(uri);
  return valid ? { ok: true, value: uri } : fail('path', "This path isn't valid. Copy it from the printer's settings, like /ipp/print.");
}

/** The parts of a saved address, to fill "Full address" in. Null when it isn't an ipp:// or ipps:// address. */
export function addressParts(uri: string | null): AddressParts | null {
  if (uri === null) return null;
  const url = parse(uri);
  const scheme = url?.protocol.slice(0, -1);
  if (!url || !isScheme(scheme)) return null;
  return { scheme, host: url.hostname, port: url.port || IPP_DEFAULTS.port, path: url.pathname || '/' };
}

/** The address of a printer in a few characters, for lists: its host, and its port when it isn't IPP's own. */
export function addressHost(uri: string | null): string | null {
  const url = uri === null ? null : parse(uri);
  if (!url) return null;
  return url.port && url.port !== IPP_DEFAULTS.port ? `${url.hostname}:${url.port}` : url.hostname;
}

/** Whether a device found is the one at a typed address: the same address, or the same host (and port, if typed). */
export function isAtAddress(device: Pick<DiscoveredPrinterResponse, 'uri'>, target: string): boolean {
  const typed = isUri(target);
  const wanted = parse(typed ? target : `ipp://${target}`);
  const found = parse(device.uri);
  if (!wanted || !found) return false;
  if (typed && found.href === wanted.href) return true;
  // Hosts of ipp:// URLs keep their case (they aren't special schemes), so compare them in lower case.
  const port = wanted.port || (typed ? IPP_DEFAULTS.port : null);
  return found.hostname.toLowerCase() === wanted.hostname.toLowerCase() && (port === null || (found.port || IPP_DEFAULTS.port) === port);
}

/**
 * What the check of one typed address found (PROTOCOL.md §8): still checking, no answer, or the connector didn't
 * answer in time. An entry that didn't answer comes back in `unreachable` exactly as it was sent. One that answered
 * is among the printers, usually at that address; `elsewhere` when the connector lists it under another one (the
 * same device seen twice is reported once), so every printer found is offered.
 */
export type AddressCheck =
  | { readonly state: 'checking' | 'no-answer' | 'expired' }
  | { readonly state: 'found' | 'elsewhere'; readonly devices: readonly DiscoveredPrinterResponse[] };

export function addressCheck(search: Pick<PrinterDiscoveryResponse, 'status' | 'printers' | 'unreachable'>, target: string): AddressCheck {
  if (search.status === 'PENDING') return { state: 'checking' };
  if (search.status === 'EXPIRED') return { state: 'expired' };
  if (search.unreachable.includes(target)) return { state: 'no-answer' };
  const devices = search.printers.filter((device) => isAtAddress(device, target));
  if (devices.length > 0) return { state: 'found', devices };
  return search.printers.length > 0 ? { state: 'elsewhere', devices: search.printers } : { state: 'no-answer' };
}

function parse(uri: string): URL | null {
  try {
    return new URL(uri);
  } catch {
    return null;
  }
}

function isScheme(value: string | undefined): value is IppScheme {
  return (IPP_SCHEMES as readonly (string | undefined)[]).includes(value);
}
