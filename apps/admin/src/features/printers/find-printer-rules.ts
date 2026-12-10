import type { ConnectorKind } from '../connectors/connector-rules';

/**
 * The ways to say which real printer prints a printer's orders (D-153): search the connector's network, check an
 * IP address (with its port), type the full address, or add it now and link it later. The same four in "Add
 * printer" and, without the last one, when linking a printer already added.
 */
export const FINDER_MODES = ['network', 'ip', 'address', 'later'] as const;
export type FinderMode = (typeof FINDER_MODES)[number];

/** The location's connector as these rules need it: its name and where it stands. Null: the location has none. */
export type FinderConnector = { readonly name: string; readonly kind: ConnectorKind } | null;

/**
 * Why a way is closed now, in the shop's words, or null when it is open. Searching and checking an address need the
 * connector online (D-132). A typed address needs a connector to print through, online or not: it is saved without
 * a check while the PC is off. Adding without a device needs nothing (D-131).
 */
export function finderModeBlocker(mode: FinderMode, connector: FinderConnector): string | null {
  if (mode === 'later') return null;
  if (connector === null) return 'Set up a connector at this location first.';
  if (connector.kind === 'revoked') return `${connector.name} is revoked. Set up a new connector here.`;
  if (mode === 'address' || connector.kind === 'online') return null;
  if (connector.kind === 'offline') return `${connector.name} is offline: turn on the shop's PC to search.`;
  return `Pair ${connector.name} first.`;
}

/** The order the ways open in: a search when it can run, else a typed address, else later. */
const PREFERENCE: readonly FinderMode[] = ['network', 'address', 'later', 'ip'];

/** The way a dialog opens with, among the ones it offers. Null when none is open (a link needs a connector). */
export function defaultFinderMode(modes: readonly FinderMode[], connector: FinderConnector): FinderMode | null {
  return PREFERENCE.find((mode) => modes.includes(mode) && finderModeBlocker(mode, connector) === null) ?? null;
}

/** The way chosen, while it stays open; the default otherwise (the connector went offline, or another location was chosen). */
export function activeFinderMode(chosen: FinderMode | null, modes: readonly FinderMode[], connector: FinderConnector): FinderMode | null {
  if (chosen !== null && modes.includes(chosen) && finderModeBlocker(chosen, connector) === null) return chosen;
  return defaultFinderMode(modes, connector);
}
