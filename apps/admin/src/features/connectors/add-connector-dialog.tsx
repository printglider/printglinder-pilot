'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { AgentCreateBody, type LocationResponse, type PairingCodeResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { SelectField, TextField } from '@/components/app/form-fields';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { useApi } from '@/lib/api/api-provider';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { FORM_ZOD_OPTIONS } from '@/lib/forms';
import { useLocations } from '../locations/use-locations';
import { useShop } from '../shops/shop-context';
import { createAgentError } from './connector-rules';

/**
 * Add a connector (D-118): its name and location. The API answers with its first pairing code, shown next. With
 * `location` the place is already chosen (a location's own "Set up connector"), so only the name is asked.
 */
export function AddConnectorDialog({
  open,
  onOpenChange,
  onCreated,
  location,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (pairing: PairingCodeResponse, name: string) => void;
  location?: Pick<LocationResponse, 'id' | 'name'>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{location ? `Set up a connector for ${location.name}` : 'Add a connector'}</DialogTitle>
          <DialogDescription>
            {location ? 'On a PC there that stays on.' : 'One for each location, on a PC that stays on.'} You&apos;ll get a code to paste in the
            installer.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <AddConnectorForm
            {...(location ? { locationId: location.id } : {})}
            onCancel={() => onOpenChange(false)}
            onCreated={(pairing, name) => {
              onOpenChange(false);
              onCreated(pairing, name);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AddConnectorForm({
  locationId,
  onCancel,
  onCreated,
}: {
  locationId?: string;
  onCancel: () => void;
  onCreated: (pairing: PairingCodeResponse, name: string) => void;
}) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const locations = useLocations(tenantId);
  const onlyLocation = locationId ?? (locations.data?.length === 1 ? locations.data[0]?.id : undefined);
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
    onSuccess: async (pairing, body) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.agents(tenantId) });
      onCreated(pairing, body.name.trim());
    },
    onError: (error) => toast.error(errorText(error, createAgentError)),
  });

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit((body) => create.mutate(body))} className="grid gap-4">
        <TextField
          control={form.control}
          name="name"
          label="Name"
          placeholder="e.g. Front PC"
          description="Use the name of the PC, so you can tell them apart later."
          autoComplete="off"
        />
        {locationId ? null : (
          <SelectField
            control={form.control}
            name="locationId"
            label="Location"
            options={(locations.data ?? []).map((location) => ({ value: location.id, label: location.name }))}
            placeholder="Choose a location"
            description="It prints on the printers of this location."
          />
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={create.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? 'Getting a code…' : 'Get pairing code'}
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}
