'use client';

import type { AgentResponse, LocationResponse } from '@selfprint/api-contract';
import { PlugIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { OwnerOnly } from '@/components/app/owner-only';
import { StatusIcon } from '@/components/app/status-icon';
import { Button } from '@/components/ui/button';
import { connectorPath } from '@/lib/routes';
import { useShop } from '../shops/shop-context';
import { AddConnectorDialog } from './add-connector-dialog';
import { connectorHelp, connectorState } from './connector-rules';
import { DownloadMenu } from './download-menu';
import { NewCodeButton, usePairingCode, type AfterPairing } from './pairing-code-dialog';

/**
 * A location's connector in one line, with the one thing that gets it sending orders (D-153): set one up there
 * (download, a name, its pairing code), get it a code, or say its PC is off. It goes wherever printers are placed:
 * each location of the Locations page, and the dialogs that add and link printers. None of them sends the shop to
 * another page to finish. `explain` adds why it matters, for the dialogs.
 */
export function LocationConnector({
  location,
  connector,
  now,
  explain = false,
  afterPairing,
}: {
  location: Pick<LocationResponse, 'id' | 'name'>;
  connector: AgentResponse | null;
  now: number;
  explain?: boolean;
  afterPairing?: AfterPairing;
}) {
  const { tenantId } = useShop();
  const code = usePairingCode(afterPairing ? { afterPairing } : {});
  const [adding, setAdding] = useState(false);
  const state = connector ? connectorState(connector, now) : null;
  const help = explain ? connectorHelp(connector && state ? { name: connector.name, kind: state.kind } : null, location.name) : null;

  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {connector && state ? (
          <Link href={connectorPath(tenantId, connector.id)} className="text-ink-soft hover:text-primary inline-flex items-center gap-2 text-sm font-medium">
            <StatusIcon glyph={state.glyph} tone={state.tone} />
            {connector.name} {state.phrase}
          </Link>
        ) : (
          <span className="text-muted-foreground inline-flex items-center gap-2 text-sm font-medium">
            <StatusIcon glyph="none" tone="idle" />
            No connector here yet
          </span>
        )}
        {connector === null ? (
          <span className="flex flex-wrap gap-2">
            <DownloadMenu size="sm" />
            <OwnerOnly>
              {(allowed) => (
                <Button size="sm" disabled={!allowed} onClick={() => setAdding(true)}>
                  <PlugIcon aria-hidden />
                  Set up connector
                </Button>
              )}
            </OwnerOnly>
          </span>
        ) : connector && state?.next === 'code' ? (
          <NewCodeButton agent={connector} code={code} now={now} label="Get pairing code" size="sm" />
        ) : null}
      </div>
      {help ? <p className="text-muted-foreground text-[13px]">{help}</p> : null}
      <AddConnectorDialog open={adding} onOpenChange={setAdding} location={location} onCreated={code.show} />
      {code.dialog}
    </div>
  );
}
