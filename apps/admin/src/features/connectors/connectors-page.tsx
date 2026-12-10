'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { AgentCreateBody, type AgentResponse, type PairingCodeResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DownloadIcon, LoaderCircleIcon, PlusIcon, SearchIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { ErrorAlert } from '@/components/app/error-alert';
import { SelectField, TextField } from '@/components/app/form-fields';
import { PageSkeleton } from '@/components/app/loading';
import { OwnerOnly } from '@/components/app/owner-only';
import { PageHeader } from '@/components/app/page-header';
import { AgentStatusBadge, OnlineBadge } from '@/components/app/status-badges';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { FORM_ZOD_OPTIONS } from '@/lib/forms';
import { formatDateTime } from '@/lib/format';
import { connectorPath } from '@/lib/routes';
import { useLocations } from '../settings/use-locations';
import { useShop } from '../shops/shop-context';
import { canSearch, createAgentError } from './connector-rules';
import { PairingCodeDialog } from './pairing-code-dialog';
import { useAgents } from './use-agents';
import { useStartDiscovery } from './use-discovery';

export function ConnectorsPage() {
  const { tenantId } = useShop();
  const agents = useAgents(tenantId);
  const [pairing, setPairing] = useState<PairingCodeResponse | null>(null);

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Connectors"
        description="A connector is the Self Print program on a PC of the shop. It sends the jobs to the printers of its location."
        actions={
          <span className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href="/downloads/printglider-edge-connector-x86_64.msi" download>
              <DownloadIcon />
              Download for Windows
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href="/downloads/printglider-edge-connector-linux-x86_64.tar.gz" download>
              <DownloadIcon />
              Download for Linux
            </a>
          </Button>
          <OwnerOnly>
            {(allowed) =>
              allowed ? (
                <AddConnectorDialog onCreated={setPairing} />
              ) : (
                <Button disabled>
                  <PlusIcon />
                  Add connector
                </Button>
              )
            }
          </OwnerOnly>
          </span>
        }
      />
      <PairingCodeDialog pairing={pairing} onClose={() => setPairing(null)} />
      <SetupGuide />
      {agents.isPending ? <PageSkeleton rows={1} /> : null}
      {agents.isError ? <ErrorAlert error={agents.error} onRetry={() => void agents.refetch()} /> : null}
      {agents.data ? (
        <Card>
          <CardContent>
            {agents.data.length === 0 ? (
              <p className="text-muted-foreground text-sm">No connectors yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Location</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Last seen</TableHead>
                    <TableHead>Printers</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {agents.data.map((agent) => (
                    <TableRow key={agent.id}>
                      <TableCell className="font-medium">{agent.name}</TableCell>
                      <TableCell>{agent.location.name}</TableCell>
                      <TableCell>
                        <span className="flex flex-wrap gap-1">
                          <AgentStatusBadge status={agent.status} />
                          {agent.status === 'PAIRED' ? <OnlineBadge online={agent.online} /> : null}
                        </span>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{agent.lastSeenAt ? formatDateTime(agent.lastSeenAt) : 'Never'}</TableCell>
                      <TableCell className="tabular-nums">{agent.printers.length}</TableCell>
                      <TableCell>
                        <span className="flex justify-end gap-2">
                          <FindPrintersButton agent={agent} />
                          <Button asChild variant="outline" size="sm">
                            <Link href={connectorPath(tenantId, agent.id)}>Open</Link>
                          </Button>
                        </span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function AddConnectorDialog({ onCreated }: { onCreated: (pairing: PairingCodeResponse) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <PlusIcon />
          Add connector
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add connector</DialogTitle>
          <DialogDescription>You&apos;ll get a pairing code to type in the Self Print program on the shop&apos;s PC.</DialogDescription>
        </DialogHeader>
        {open ? (
          <AddConnectorForm
            onCreated={(pairing) => {
              setOpen(false);
              onCreated(pairing);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AddConnectorForm({ onCreated }: { onCreated: (pairing: PairingCodeResponse) => void }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const locations = useLocations(tenantId);
  const onlyLocation = locations.data?.length === 1 ? locations.data[0]?.id : undefined;
  const form = useForm({
    resolver: zodResolver(AgentCreateBody, FORM_ZOD_OPTIONS),
    defaultValues: { name: '', locationId: onlyLocation ?? '' },
  });

  // With one location there is nothing to choose: fill it in once the list arrives.
  useEffect(() => {
    if (onlyLocation && form.getValues('locationId') === '') form.setValue('locationId', onlyLocation);
  }, [onlyLocation, form]);

  const create = useMutation({
    mutationFn: (body: AgentCreateBody) => api('createAgent', { params: { tenantId }, body }),
    onSuccess: async (pairing) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.agents(tenantId) });
      onCreated(pairing);
    },
    onError: (error) => toast.error(errorText(error, createAgentError)),
  });

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit((body) => create.mutate(body))} className="grid gap-4">
        <TextField control={form.control} name="name" label="Name" description="e.g. Front desk PC." />
        <SelectField
          control={form.control}
          name="locationId"
          label="Location"
          options={(locations.data ?? []).map((location) => ({ value: location.id, label: location.name }))}
          placeholder="Choose a location"
          description="It prints on the printers of this location."
        />
        <DialogFooter>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? 'Saving…' : 'Add connector'}
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}

/**
 * "Find printers" from the list (AGENTS.md §6, D-144): starts a search with no addresses and opens the connector's
 * page, where the result shows up. Only an online connector can search: the Status column already says why not.
 * A revoked connector never can, so it gets no button.
 */
function FindPrintersButton({ agent }: { agent: AgentResponse }) {
  const { tenantId } = useShop();
  const router = useRouter();
  const search = useStartDiscovery(tenantId, agent.id);
  if (agent.status === 'REVOKED') return null;
  return (
    <OwnerOnly>
      {(allowed) => (
        <Button
          variant="outline"
          size="sm"
          aria-label={`Find printers with ${agent.name}`}
          disabled={!allowed || !canSearch(agent) || search.isPending}
          onClick={() => search.mutate([], { onSuccess: () => router.push(connectorPath(tenantId, agent.id)) })}
        >
          {search.isPending ? <LoaderCircleIcon className="animate-spin" /> : <SearchIcon />}
          Find printers
        </Button>
      )}
    </OwnerOnly>
  );
}

/** Pilot: the five steps to get a location printing, in order, like an onboarding checklist. */
function SetupGuide() {
  const steps = [
    { title: 'Download', text: 'Use "Download for Windows" (or Linux) on the PC of the shop that stays on.' },
    { title: 'Add connector', text: 'Press "Add connector", pick the location and copy the 8-letter pairing code. It lasts 15 minutes.' },
    { title: 'Install', text: 'Open the installer on that PC and paste the code. The connector starts with Windows and reconnects by itself.' },
    { title: 'Find printers', text: 'When it shows Online, press "Find printers" and link each printer you want to use.' },
    { title: 'Test', text: 'Open the printer in Locations & Printers and press "Print test page".' },
  ];
  return (
    <Card>
      <CardContent className="grid gap-4">
        <p className="text-sm font-semibold">Set up a location in 5 steps</p>
        <ol className="grid gap-4 sm:grid-cols-5">
          {steps.map((step, i) => (
            <li key={step.title} className="grid content-start gap-1">
              <span className="flex items-center gap-2 text-sm font-medium">
                <span className="bg-primary text-primary-foreground grid size-6 place-items-center rounded-full text-xs font-semibold">{i + 1}</span>
                {step.title}
              </span>
              <span className="text-muted-foreground text-xs">{step.text}</span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
