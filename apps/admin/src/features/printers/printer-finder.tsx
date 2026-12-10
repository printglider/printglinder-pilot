'use client';

import type { AgentResponse, DiscoveredPrinterResponse } from '@selfprint/api-contract';
import { ClockIcon, GlobeIcon, LoaderCircleIcon, NetworkIcon, RadarIcon, SearchIcon, TriangleAlertIcon, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { PrinterGlyph, printerShape } from '@/components/art/glyphs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { countOf } from '@/lib/format';
import { cn } from '@/lib/utils';
import { canLinkDevice, connectorState } from '../connectors/connector-rules';
import { DiscoveredDevice, DiscoveredDeviceFeatures } from '../connectors/discovered-device';
import { NoPdfHelp } from '../connectors/no-pdf-help';
import { useStartedSearch } from '../connectors/use-discovery';
import { useShop } from '../shops/shop-context';
import { finderModeBlocker, type FinderConnector, type FinderMode } from './find-printer-rules';
import {
  addressCheck,
  addressParts,
  buildIppUri,
  IPP_DEFAULTS,
  IPP_SCHEME_LABEL,
  IPP_SCHEMES,
  ipTarget,
  type AddressField,
  type AddressParts,
  type IppScheme,
} from './printer-address';
import { vendorFromDevice } from './printer-rules';

/** The printer chosen to print the orders: a device that answered, an address typed and not checked, or none yet. */
export type FinderChoice =
  | { readonly kind: 'device'; readonly device: DiscoveredPrinterResponse }
  | { readonly kind: 'address'; readonly uri: string }
  | { readonly kind: 'later' };

const LATER_CHOICE: FinderChoice = { kind: 'later' };

/**
 * The choice a dialog keeps from the finder: it counts only while the way and the connector it was made with stay
 * the same (another location, or the connector going offline, starts over). "Later" needs no choice.
 */
export function useFinderChoice(mode: FinderMode | null, connectorId: string | null) {
  const [tagged, setTagged] = useState<{ mode: FinderMode; agentId: string; value: FinderChoice } | null>(null);
  const choice: FinderChoice | null =
    mode === 'later' ? LATER_CHOICE : tagged && tagged.mode === mode && tagged.agentId === connectorId ? tagged.value : null;
  const onChoice = (value: FinderChoice | null) => setTagged(value && mode && connectorId ? { mode, agentId: connectorId, value } : null);
  return { choice, onChoice };
}

const MODE_TEXT: Record<FinderMode, { readonly label: string; readonly icon: LucideIcon; readonly hint: string }> = {
  network: { label: 'Search network', icon: RadarIcon, hint: 'The connector looks for the printers that announce themselves on its network.' },
  ip: { label: 'By IP', icon: NetworkIcon, hint: "Type the printer's IP address or name, and its port if it isn't 631. The connector checks it." },
  address: { label: 'Full address', icon: GlobeIcon, hint: "IPP or IPPS, address, port and path, as the printer's settings page shows them." },
  later: { label: 'Link later', icon: ClockIcon, hint: "Add it now with its name. It takes no orders until you link it to the real printer." },
};

/**
 * Which real printer prints a printer's orders, found one of four ways (D-153): the connector's search of its
 * network, a check of one IP address (and port), the full address typed (checked when the connector is online,
 * saved as typed when it isn't), or none yet. Each way reports its choice with `onChoice`; the dialog around it
 * decides what to save. Everything a device says comes from the LAN: it is only ever rendered as text (D-144).
 */
export function PrinterFinder({
  connector,
  now,
  modes,
  mode,
  onModeChange,
  onChoice,
  alsoPickable,
  savedUri,
}: {
  /** The connector of the printer's location; null when it has none. */
  connector: AgentResponse | null;
  now: number;
  modes: readonly FinderMode[];
  mode: FinderMode;
  onModeChange: (mode: FinderMode) => void;
  onChoice: (choice: FinderChoice | null) => void;
  /** A printer whose own device stays pickable: the one being linked again. */
  alsoPickable?: string;
  /** The address saved now, to start "Full address" from it. */
  savedUri?: string | null;
}) {
  const state = connector ? connectorState(connector, now) : null;
  const finderConnector: FinderConnector = connector && state ? { name: connector.name, kind: state.kind } : null;
  const shared = { onChoice, ...(alsoPickable ? { alsoPickable } : {}) };
  // What is typed in one address way starts the other: a printer that doesn't answer at its IP is often found
  // with its full address, and the IP shouldn't be typed twice.
  const [typed, setTyped] = useState<TypedAddress>(() => {
    const saved = addressParts(savedUri ?? null);
    return { host: saved?.host ?? '', port: saved && saved.port !== IPP_DEFAULTS.port ? saved.port : '' };
  });

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <ModeSwitch modes={modes} mode={mode} connector={finderConnector} onChange={onModeChange} />
        <p className="text-muted-foreground text-[13px]">{MODE_TEXT[mode].hint}</p>
      </div>
      {mode === 'network' && connector ? <NetworkSearch agent={connector} {...shared} /> : null}
      {(mode === 'ip' || mode === 'address') && connector && state ? (
        <AddressLookup
          key={mode}
          kind={mode}
          agent={connector}
          online={state.kind === 'online'}
          phrase={state.phrase}
          start={typed}
          onTyped={setTyped}
          {...(savedUri ? { savedUri } : {})}
          {...shared}
        />
      ) : null}
    </div>
  );
}

/** The four ways as one row of choices; a way that can't be used now says why on hover. */
function ModeSwitch({
  modes,
  mode,
  connector,
  onChange,
}: {
  modes: readonly FinderMode[];
  mode: FinderMode;
  connector: FinderConnector;
  onChange: (mode: FinderMode) => void;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label="How to find the printer" className={cn('bg-secondary grid gap-1 rounded-lg p-1', modes.length > 3 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3')}>
      {modes.map((option) => {
        const blocker = finderModeBlocker(option, connector);
        const Icon = MODE_TEXT[option].icon;
        return (
          <label
            key={option}
            title={blocker ?? undefined}
            className={cn(
              'flex min-h-10 items-center justify-center gap-2 rounded-md px-2 py-1.5 text-center text-sm leading-tight font-semibold transition-colors',
              'has-[:focus-visible]:ring-ring/50 has-[:focus-visible]:ring-[3px]',
              option === mode ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground',
              blocker ? 'cursor-not-allowed opacity-45' : option === mode ? '' : 'hover:text-foreground cursor-pointer',
            )}
          >
            <input type="radio" name={name} className="sr-only" checked={option === mode} disabled={blocker !== null} onChange={() => onChange(option)} />
            <Icon className="size-4 shrink-0 max-sm:hidden" aria-hidden />
            {MODE_TEXT[option].label}
          </label>
        );
      })}
    </div>
  );
}

/** "Search network": the connector browses its network (D-132), and the shop picks one of the printers found. */
function NetworkSearch({ agent, alsoPickable, onChoice }: { agent: AgentResponse; alsoPickable?: string; onChoice: (choice: FinderChoice | null) => void }) {
  const { tenantId } = useShop();
  const lookup = useStartedSearch(tenantId, agent.id);
  const [picked, setPicked] = useState<string | null>(null);
  const search = lookup.search;

  const start = () => {
    setPicked(null);
    onChoice(null);
    lookup.run([]);
  };

  return (
    <div className="grid gap-3">
      {lookup.busy ? (
        <Working>{agent.name} is looking for printers on its network. It can take up to 30 seconds.</Working>
      ) : (
        <div>
          <Button type="button" variant="outline" onClick={start}>
            <SearchIcon aria-hidden />
            {search ? 'Search again' : 'Find printers'}
          </Button>
        </div>
      )}
      {search?.status === 'EXPIRED' && !lookup.busy ? (
        <Warning>{agent.name} didn&apos;t answer in time. Check that the shop&apos;s PC is on, then search again.</Warning>
      ) : null}
      {search?.status === 'DONE' && !lookup.busy ? (
        search.printers.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No printers answered on {agent.name}&apos;s network. If you know the printer&apos;s IP address, use &ldquo;By IP&rdquo;.
          </p>
        ) : (
          <FoundList
            legend={countOf(search.printers.length, 'printer found', 'printers found')}
            devices={search.printers}
            picked={picked}
            {...(alsoPickable ? { alsoPickable } : {})}
            onPick={(device) => {
              setPicked(device.uri);
              onChoice({ kind: 'device', device });
            }}
          />
        )
      ) : null}
    </div>
  );
}

/** The address and port typed last, in either address way. */
interface TypedAddress {
  readonly host: string;
  readonly port: string;
}

/** Where an address way starts: what was typed last; for the full address, the rest from the saved one or the usual. */
function startParts(kind: 'ip' | 'address', savedUri: string | undefined, typed: TypedAddress): AddressParts {
  if (kind === 'ip') return { scheme: IPP_DEFAULTS.scheme, host: typed.host, port: typed.port, path: IPP_DEFAULTS.path };
  const base = addressParts(savedUri ?? null) ?? { scheme: IPP_DEFAULTS.scheme, host: '', port: IPP_DEFAULTS.port, path: IPP_DEFAULTS.path };
  return { ...base, host: typed.host || base.host, port: typed.port || base.port };
}

/**
 * "By IP" and "Full address": the connector checks the address typed (PROTOCOL.md §8, a probe), and the printer
 * that answers there is picked. While the connector isn't online, a full address can still be saved as typed, with
 * the risk said plainly: there is no device check (D-130).
 */
function AddressLookup({
  kind,
  agent,
  online,
  phrase,
  start,
  onTyped,
  savedUri,
  alsoPickable,
  onChoice,
}: {
  kind: 'ip' | 'address';
  agent: AgentResponse;
  online: boolean;
  /** Where the connector stands, for a sentence: "is offline". */
  phrase: string;
  start: TypedAddress;
  onTyped: (typed: TypedAddress) => void;
  savedUri?: string;
  alsoPickable?: string;
  onChoice: (choice: FinderChoice | null) => void;
}) {
  const { tenantId } = useShop();
  const lookup = useStartedSearch(tenantId, agent.id);
  const ids = { scheme: useId(), host: useId(), port: useId(), path: useId(), error: useId() };
  const [parts, setParts] = useState<AddressParts>(() => startParts(kind, savedUri, start));
  const [target, setTarget] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const autoPicked = useRef<string | null>(null);

  const typed = kind === 'ip' ? ipTarget(parts.host, parts.port) : buildIppUri(parts);
  const outcome = lookup.search && target ? addressCheck(lookup.search, target) : null;
  const showError = !typed.ok && (tried || (!online && parts.host.trim() !== ''));
  const error = showError && !typed.ok ? typed : null;
  const unchecked = !online && kind === 'address' && typed.ok ? typed.value : null;

  // Not online: a valid full address is the choice itself, saved as typed. Once online, it has to be checked.
  // onChoice is the dialog's setter: only these two decide.
  useEffect(() => {
    onChoice(unchecked ? { kind: 'address', uri: unchecked } : null);
  }, [online, unchecked]);

  const pick = (device: DiscoveredPrinterResponse) => {
    setPicked(device.uri);
    onChoice({ kind: 'device', device });
  };
  const pickable = (device: DiscoveredPrinterResponse) => isPickable(device, alsoPickable);

  // The address typed is the printer wanted: when one printer that can be linked answered there, it is picked.
  useEffect(() => {
    const searchId = lookup.search?.discoveryId ?? null;
    if (outcome?.state !== 'found' || searchId === null || autoPicked.current === searchId) return;
    autoPicked.current = searchId;
    const only = outcome.devices.filter(pickable);
    if (only.length === 1 && only[0]) pick(only[0]);
    // Once per search: `outcome` is derived from it.
  }, [outcome?.state, lookup.search?.discoveryId]);

  const change = (patch: Partial<AddressParts>) => {
    const next = { ...parts, ...patch };
    setParts(next);
    onTyped({ host: next.host, port: next.port });
    if (target === null) return;
    lookup.reset();
    setTarget(null);
    setPicked(null);
    onChoice(null);
  };

  const check = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (!typed.ok || !online) return;
    setTarget(typed.value);
    setPicked(null);
    onChoice(null);
    lookup.run([typed.value]);
  };

  const invalid = (field: AddressField) => error?.field === field;
  const inputProps = (field: AddressField) => ({
    'aria-invalid': invalid(field) || undefined,
    'aria-describedby': invalid(field) ? ids.error : undefined,
    autoComplete: 'off',
    spellCheck: false,
  });

  return (
    <div className="grid gap-3">
      <form onSubmit={check} className="grid gap-3">
        {kind === 'ip' ? (
          <div className="flex flex-wrap items-end gap-3">
            <Field id={ids.host} label="IP address or name" className="min-w-52 flex-1">
              <Input id={ids.host} value={parts.host} onChange={(e) => change({ host: e.target.value })} placeholder="192.168.1.80" {...inputProps('host')} />
            </Field>
            <Field id={ids.port} label="Port (optional)" className="w-32">
              <Input
                id={ids.port}
                value={parts.port}
                onChange={(e) => change({ port: e.target.value })}
                inputMode="numeric"
                placeholder={IPP_DEFAULTS.port}
                {...inputProps('port')}
              />
            </Field>
            <CheckButton busy={lookup.busy} />
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-[10.5rem_minmax(0,1fr)_6.5rem]">
              <Field id={ids.scheme} label="Protocol">
                <Select value={parts.scheme} onValueChange={(value) => change({ scheme: value as IppScheme })}>
                  <SelectTrigger id={ids.scheme} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {IPP_SCHEMES.map((scheme) => (
                      <SelectItem key={scheme} value={scheme}>
                        {IPP_SCHEME_LABEL[scheme]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field id={ids.host} label="IP address or name">
                <Input id={ids.host} value={parts.host} onChange={(e) => change({ host: e.target.value })} placeholder="192.168.1.80" {...inputProps('host')} />
              </Field>
              <Field id={ids.port} label="Port">
                <Input id={ids.port} value={parts.port} onChange={(e) => change({ port: e.target.value })} inputMode="numeric" {...inputProps('port')} />
              </Field>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <Field id={ids.path} label="Path" className="min-w-52 flex-1">
                <Input id={ids.path} value={parts.path} onChange={(e) => change({ path: e.target.value })} placeholder={IPP_DEFAULTS.path} {...inputProps('path')} />
              </Field>
              {online ? <CheckButton busy={lookup.busy} /> : null}
            </div>
            <p className="text-[13px] break-all">
              <span className="text-muted-foreground">Prints to </span>
              <span className="font-mono">{typed.ok ? typed.value : '…'}</span>
            </p>
          </>
        )}
        {error ? (
          <p id={ids.error} className="text-destructive text-[13px]">
            {error.message}
          </p>
        ) : null}
      </form>

      {!online ? (
        <Warning>
          {agent.name} {phrase}, so this address can&apos;t be checked now. Save it only if you&apos;re sure: with a wrong address, the orders go to
          another printer, or to none. You can check it later from the printer&apos;s page.
        </Warning>
      ) : null}

      {online && target && lookup.busy ? <Working>Checking {target}…</Working> : null}
      {online && target && outcome && !lookup.busy ? (
        outcome.state === 'no-answer' ? (
          <Warning>
            No printer answered at {target}.{' '}
            {kind === 'ip'
              ? `Check that it's on and on the same network as ${agent.name}. If it uses another path, use “Full address”.`
              : "Check the address, the port and the path in the printer's settings."}
          </Warning>
        ) : outcome.state === 'expired' ? (
          <Warning>{agent.name} didn&apos;t answer in time. Check that the shop&apos;s PC is on, then try again.</Warning>
        ) : outcome.state === 'found' || outcome.state === 'elsewhere' ? (
          <FoundList
            legend={outcome.state === 'found' ? 'It answered' : 'It answered, under another address. Pick it here'}
            devices={outcome.devices}
            picked={picked}
            {...(alsoPickable ? { alsoPickable } : {})}
            onPick={pick}
          />
        ) : null
      ) : null}
    </div>
  );
}

function CheckButton({ busy }: { busy: boolean }) {
  return (
    <Button type="submit" variant="outline" disabled={busy}>
      {busy ? <LoaderCircleIcon className="animate-spin" aria-hidden /> : <SearchIcon aria-hidden />}
      {busy ? 'Checking…' : 'Check'}
    </Button>
  );
}

function Field({ id, label, className, children }: { id: string; label: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn('grid gap-2', className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function Working({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-ink-soft flex items-center gap-2.5 text-sm">
      <LoaderCircleIcon className="text-primary size-4 shrink-0 animate-spin" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

function Warning({ children }: { children: ReactNode }) {
  return (
    <p className="text-warning-foreground flex items-start gap-2 text-sm">
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

/**
 * A device can be picked when it can be linked (canLinkDevice, D-144), or when it is already the printer being
 * linked again, as long as it takes PDF.
 */
function isPickable(device: DiscoveredPrinterResponse, alsoPickable: string | undefined): boolean {
  return canLinkDevice(device) || (alsoPickable !== undefined && device.linkedPrinter?.id === alsoPickable && device.acceptsPdf !== false);
}

/** The devices that answered, as one group of radio choices. */
function FoundList({
  legend,
  devices,
  picked,
  alsoPickable,
  onPick,
}: {
  legend: string;
  devices: readonly DiscoveredPrinterResponse[];
  picked: string | null;
  alsoPickable?: string;
  onPick: (device: DiscoveredPrinterResponse) => void;
}) {
  const name = useId();
  return (
    <fieldset className="grid gap-2" aria-live="polite">
      <legend className="mb-2 text-[13px] font-semibold">{legend}</legend>
      <div className="grid max-h-72 gap-1 overflow-y-auto">
        {devices.map((device) => (
          <FoundOption
            key={device.uri}
            name={name}
            device={device}
            pickable={isPickable(device, alsoPickable)}
            checked={device.uri === picked}
            onPick={() => onPick(device)}
          />
        ))}
      </div>
    </fieldset>
  );
}

/** One device that answered, as a radio choice; when it can't be picked, why, and for PDF what to do. */
function FoundOption({
  name,
  device,
  pickable,
  checked,
  onPick,
}: {
  name: string;
  device: DiscoveredPrinterResponse;
  pickable: boolean;
  checked: boolean;
  onPick: () => void;
}) {
  const noPdf = !pickable && device.acceptsPdf === false;
  const why = pickable ? null : noPdf ? "It can't print PDF files, so it can't print orders." : device.linkedPrinter ? `Already added as ${device.linkedPrinter.name}.` : null;
  return (
    <label
      className={cn(
        'flex items-start gap-3 rounded-lg px-3 py-3 transition-colors',
        pickable ? 'hover:bg-accent has-[:checked]:bg-primary-soft cursor-pointer' : 'opacity-70',
        'has-[:focus-visible]:ring-ring/50 has-[:focus-visible]:ring-[3px]',
      )}
    >
      <input type="radio" name={name} className="sr-only" checked={checked} disabled={!pickable} onChange={onPick} />
      <PrinterGlyph tone="idle" shape={printerShape(vendorFromDevice(device.makeAndModel))} />
      <span className="grid min-w-0 flex-1 gap-1.5">
        <DiscoveredDevice device={device} />
        <DiscoveredDeviceFeatures device={device} />
        {why ? (
          <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-[13px]">
            {why}
            {noPdf ? <NoPdfHelp device={device} /> : null}
          </span>
        ) : null}
      </span>
      <span
        aria-hidden
        className={cn('mt-1 size-4 shrink-0 rounded-full border-2', checked ? 'border-primary border-[5px]' : 'border-input', !pickable && 'invisible')}
      />
    </label>
  );
}
