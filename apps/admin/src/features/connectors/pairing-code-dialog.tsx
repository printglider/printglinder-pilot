'use client';

import type { AgentResponse, PairingCodeResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRoundIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { CopyButton } from '@/components/app/copy-button';
import { OwnerOnly } from '@/components/app/owner-only';
import { ConnectorGlyph } from '@/components/art/glyphs';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { formatCountdown } from '@/lib/format';
import { connectorPath } from '@/lib/routes';
import { useNow } from '@/lib/use-now';
import { cn } from '@/lib/utils';
import { useShop } from '../shops/shop-context';
import { newCodeWarning, PAIRING_CODE_MINUTES, pairingCodeError, withNewCode } from './connector-rules';
import { useAgents } from './use-agents';

/** A code on screen: the response, the connector's name and when it was shown (the countdown starts there). */
interface ShownCode {
  readonly pairing: PairingCodeResponse;
  readonly name: string;
  readonly shownAt: number;
}

/** Under two minutes left, the countdown turns amber. */
const LOW_MS = 2 * 60_000;

/**
 * What the code's window offers once the PC took the code: go and find its printers (the connector's page), or
 * just continue, when the window opened in the middle of something else (adding a printer).
 */
export type AfterPairing = 'find-printers' | 'continue';

/**
 * Pairing codes, shown ONCE (D-091, D-118): the API keeps only their hash. A code lives in this hook's state and
 * is gone when its dialog closes; it never enters the query cache or the URL. `request` asks for a new code for
 * a connector, `show` shows the one creating a connector returned, and `dialog` goes once in the page.
 */
export function usePairingCode({ afterPairing = 'find-printers' }: { afterPairing?: AfterPairing } = {}) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const [shown, setShown] = useState<ShownCode | null>(null);

  const newCode = useMutation({
    mutationFn: ({ agentId }: { agentId: string; name: string }) => api('newAgentPairingCode', { params: { tenantId, agentId } }),
    onSuccess: async (pairing, { name }) => {
      queryClient.setQueryData<AgentResponse[]>(queryKeys.agents(tenantId), (agents) => agents && withNewCode(agents, pairing));
      setShown({ pairing, name, shownAt: Date.now() });
      await queryClient.invalidateQueries({ queryKey: queryKeys.agents(tenantId) });
    },
    onError: (error) => toast.error(errorText(error, pairingCodeError)),
  });

  const target = (agent: Pick<AgentResponse, 'id' | 'name'>) => ({ agentId: agent.id, name: agent.name });
  return {
    request: (agent: Pick<AgentResponse, 'id' | 'name'>) => newCode.mutate(target(agent)),
    /** For a confirmation dialog, which waits for the answer. */
    requestAsync: (agent: Pick<AgentResponse, 'id' | 'name'>) => newCode.mutateAsync(target(agent)),
    pending: newCode.isPending,
    show: (pairing: PairingCodeResponse, name: string) => setShown({ pairing, name, shownAt: Date.now() }),
    dialog: (
      <Dialog open={shown !== null} onOpenChange={(open) => !open && setShown(null)}>
        {/* A stray click outside would lose the code: only Done, Close or Escape close it. */}
        <DialogContent className="sm:max-w-[520px]" onInteractOutside={(event) => event.preventDefault()}>
          {shown ? (
            <CodeBody
              key={shown.pairing.pairingCode}
              shown={shown}
              afterPairing={afterPairing}
              pending={newCode.isPending}
              onNewCode={() => newCode.mutate({ agentId: shown.pairing.agentId, name: shown.name })}
              onClose={() => setShown(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    ),
  };
}

function CodeBody({
  shown,
  afterPairing,
  pending,
  onNewCode,
  onClose,
}: {
  shown: ShownCode;
  afterPairing: AfterPairing;
  pending: boolean;
  onNewCode: () => void;
  onClose: () => void;
}) {
  const { tenantId } = useShop();
  const agents = useAgents(tenantId, 5_000);
  const now = useNow(1000);
  const { pairing, name } = shown;
  const left = Date.parse(pairing.expiresAt) - now;
  // The list has it waiting for this code (withNewCode, or the refetch after adding it): "Paired" now means it took it.
  const agent = agents.data?.find((candidate) => candidate.id === pairing.agentId);

  if (agent?.status === 'PAIRED') {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{name} is paired</DialogTitle>
          <DialogDescription>
            {agent.online
              ? 'It is online and ready to send orders. Next, find the printers on its network.'
              : 'It shows Online here once it connects, in a few seconds. Then find the printers on its network.'}
          </DialogDescription>
        </DialogHeader>
        <div className="grid justify-items-center py-2">
          <ConnectorGlyph tone={agent.online ? 'ok' : 'idle'} size={72} />
        </div>
        <DialogFooter>
          {afterPairing === 'continue' ? (
            <Button onClick={onClose}>Continue</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose}>
                Done
              </Button>
              <Button asChild>
                <Link href={connectorPath(tenantId, pairing.agentId)} onClick={onClose}>
                  Find printers
                </Link>
              </Button>
            </>
          )}
        </DialogFooter>
      </>
    );
  }

  if (left <= 0) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Pairing code for {name}</DialogTitle>
          <DialogDescription className="text-warning-foreground">This code ran out. Get a new one and paste it within {PAIRING_CODE_MINUTES} minutes.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button onClick={onNewCode} disabled={pending}>
            {pending ? 'Getting a code…' : 'Get a new code'}
          </Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Pairing code for {name}</DialogTitle>
        <DialogDescription>On {name}, run the installer and paste this code. It works once.</DialogDescription>
      </DialogHeader>
      <div className="grid justify-items-center gap-5 py-2">
        <FlipCode code={pairing.pairingCode} />
        <div className="flex items-center gap-4">
          <CountdownRing left={left} total={Date.parse(pairing.expiresAt) - shown.shownAt} />
          <p className="text-muted-foreground max-w-60 text-sm">You won&apos;t see it again after you close this window.</p>
        </div>
      </div>
      <DialogFooter>
        <CopyButton text={pairing.pairingCode} label="Copy code">
          Copy code
        </CopyButton>
        <Button onClick={onClose}>Done</Button>
      </DialogFooter>
    </>
  );
}

export type PairingCode = ReturnType<typeof usePairingCode>;

/** Asks before a new code replaces a live one (newCodeWarning): a paired PC stops at once, a waiting code stops working. */
export function NewCodeConfirm({
  agent,
  code,
  warning,
  open,
  onOpenChange,
}: {
  agent: AgentResponse;
  code: PairingCode;
  warning: { text: string; destructive: boolean };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Get a new pairing code for ${agent.name}?`}
      description={warning.text}
      confirmLabel="Get a new code"
      destructive={warning.destructive}
      onConfirm={() => code.requestAsync(agent)}
    />
  );
}

/** A new pairing code: asks first when one would stop something, else gets it at once (the last code ran out). */
export function NewCodeButton({
  agent,
  code,
  now,
  label,
  ariaLabel,
  size,
}: {
  agent: AgentResponse;
  code: PairingCode;
  now: number;
  label: string;
  ariaLabel?: string;
  size?: 'sm';
}) {
  const [asking, setAsking] = useState(false);
  const warning = newCodeWarning(agent, now);
  return (
    <OwnerOnly>
      {(allowed) => (
        <>
          <Button
            variant="outline"
            size={size}
            aria-label={ariaLabel}
            disabled={!allowed || code.pending}
            onClick={() => (warning ? setAsking(true) : code.request(agent))}
          >
            <KeyRoundIcon aria-hidden />
            {label}
          </Button>
          {warning ? <NewCodeConfirm agent={agent} code={code} warning={warning} open={asking} onOpenChange={setAsking} /> : null}
        </>
      )}
    </OwnerOnly>
  );
}

/** The code as two groups of four tiles, flipping in one after another. Read out letter by letter. */
function FlipCode({ code }: { code: string }) {
  const groups = [code.slice(0, 4), code.slice(4)];
  return (
    <div role="img" aria-label={`Pairing code: ${code.split('').join(' ')}`} className="flex items-center gap-3.5">
      {groups.map((group, g) => (
        <span key={g} className="flex gap-1.5">
          {group.split('').map((char, i) => (
            <span
              key={i}
              style={{ animationDelay: `${(g * 4 + i) * 60}ms` }}
              className="bg-sidebar text-primary-foreground animate-flip relative grid h-14 w-10 place-items-center rounded-[7px] font-mono text-[28px] font-semibold after:absolute after:inset-x-0 after:top-1/2 after:h-px after:bg-black/50 after:content-['']"
            >
              {char}
            </span>
          ))}
        </span>
      ))}
    </div>
  );
}

const RING_R = 27;
const RING_C = 2 * Math.PI * RING_R;

/** Time left as a ring that empties, with m:ss in the middle. */
function CountdownRing({ left, total }: { left: number; total: number }) {
  const fraction = Math.min(1, Math.max(0, left / Math.max(1, total)));
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" role="img" aria-label={`${formatCountdown(left)} left`} className="shrink-0">
      <circle cx="32" cy="32" r={RING_R} fill="none" strokeWidth="5" className="stroke-hairline" />
      <circle
        cx="32"
        cy="32"
        r={RING_R}
        fill="none"
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={RING_C}
        strokeDashoffset={RING_C * (1 - fraction)}
        transform="rotate(-90 32 32)"
        className={cn('transition-[stroke-dashoffset] duration-1000 ease-linear', left < LOW_MS ? 'stroke-warning' : 'stroke-primary')}
      />
      <text x="32" y="36.5" textAnchor="middle" className="fill-foreground font-mono text-[13px] font-semibold">
        {formatCountdown(left)}
      </text>
    </svg>
  );
}
