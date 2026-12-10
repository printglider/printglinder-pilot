'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { LocationCreateBody, LocationPatchBody, type LocationResponse } from '@selfprint/api-contract';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2Icon } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { SelectField, TextField } from '@/components/app/form-fields';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { useApi } from '@/lib/api/api-provider';
import { isApiRequestError } from '@/lib/api/client';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { useAdminSession } from '@/lib/auth';
import { API_URL } from '@/lib/config';
import { FORM_ZOD_OPTIONS, markServerIssues, pickDirty } from '@/lib/forms';
import { timeZoneOptions } from '@/lib/time-zones';
import { useShop } from '../shops/shop-context';
import { updateLocationError } from './location-errors';

const LOCATION_FIELDS = ['name', 'address', 'city', 'state', 'zip', 'county', 'timezone'] as const;

/**
 * Add a location, or change one (only the fields that changed are sent). OWNER only (D-115). Deleting starts here,
 * at the foot of the form, away from the everyday buttons: `onDelete` opens DeleteLocationDialog. `onSaved` gets
 * the location as saved, so a flow that needed one (adding a printer) goes on with it.
 */
export function LocationDialog({
  location,
  open,
  onOpenChange,
  onDelete,
  onSaved,
}: {
  location?: LocationResponse;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete?: () => void;
  onSaved?: (location: LocationResponse) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[600px]">
        <DialogHeader>
          <DialogTitle>{location ? `Edit ${location.name}` : 'Add a location'}</DialogTitle>
          <DialogDescription>The sales tax depends on the state and the county: check them.</DialogDescription>
        </DialogHeader>
        {open ? (
          <LocationForm
            {...(location ? { location } : {})}
            onDone={() => onOpenChange(false)}
            {...(onSaved ? { onSaved } : {})}
            {...(location && onDelete
              ? {
                  onDelete: () => {
                    onOpenChange(false);
                    onDelete();
                  },
                }
              : {})}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function LocationForm({
  location,
  onDone,
  onDelete,
  onSaved,
}: {
  location?: LocationResponse;
  onDone: () => void;
  onDelete?: () => void;
  onSaved?: (location: LocationResponse) => void;
}) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const defaults = {
    name: location?.name ?? '',
    address: location?.address ?? '',
    city: location?.city ?? '',
    state: location?.state ?? 'FL',
    zip: location?.zip ?? '',
    county: location?.county ?? '',
    timezone: location?.timezone ?? 'America/New_York',
  };
  const form = useForm({
    resolver: zodResolver(location ? LocationPatchBody : LocationCreateBody, FORM_ZOD_OPTIONS),
    defaultValues: defaults,
  });

  const save = useMutation({
    mutationFn: (values: typeof defaults) =>
      location
        ? api('updateLocation', { params: { tenantId, locationId: location.id }, body: pickDirty(values, form.formState.dirtyFields) })
        : api('createLocation', { params: { tenantId }, body: values }),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.locations(tenantId) });
      toast.success(location ? `${saved.name} saved.` : `${saved.name} added. Next, set up a connector on a PC there.`);
      onDone();
      onSaved?.(saved);
    },
    onError: (error) => {
      if (isApiRequestError(error) && markServerIssues(error.issues, LOCATION_FIELDS, form.setError)) return;
      toast.error(errorText(error, updateLocationError));
    },
  });

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit((values) => save.mutate(values as typeof defaults))} className="grid gap-4">
        <TextField control={form.control} name="name" label="Name" placeholder="e.g. Downtown" />
        <TextField control={form.control} name="address" label="Street address" placeholder="e.g. 1 Main St" autoComplete="street-address" />
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField control={form.control} name="city" label="City" autoComplete="address-level2" />
          <TextField control={form.control} name="state" label="State" placeholder="FL" maxLength={2} autoComplete="address-level1" />
          <TextField control={form.control} name="zip" label="ZIP code" inputMode="numeric" autoComplete="postal-code" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField control={form.control} name="county" label="County" placeholder="e.g. Miami-Dade" />
          <SelectField control={form.control} name="timezone" label="Time zone" options={timeZoneOptions(location?.timezone)} />
        </div>
        <DialogFooter>
          {onDelete ? (
            <Button type="button" variant="ghost" className="text-destructive hover:text-destructive sm:mr-auto" onClick={onDelete} disabled={save.isPending}>
              <Trash2Icon aria-hidden />
              Delete location…
            </Button>
          ) : null}
          <Button type="button" variant="ghost" onClick={onDone} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending || (location !== undefined && !form.formState.isDirty)}>
            {save.isPending ? 'Saving…' : location ? 'Save changes' : 'Add location'}
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}

/** Thrown when the API has no DELETE for locations yet: the dialog says it is coming. */
class NotAvailableYet extends Error {}

/**
 * Pilot: delete a location after typing its name. The core has no delete endpoint yet (asked to the tech lead): the
 * call is DELETE /admin/tenants/:tenantId/locations/:locationId, and until it exists the dialog says so.
 */
export function DeleteLocationDialog({ location, open, onOpenChange }: { location: LocationResponse; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { tenantId } = useShop();
  const { getToken } = useAdminSession();
  const queryClient = useQueryClient();

  const remove = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      const res = await fetch(`${API_URL}/admin/tenants/${encodeURIComponent(tenantId)}/locations/${encodeURIComponent(location.id)}`, {
        method: 'DELETE',
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
      if (res.status === 404 || res.status === 405) throw new NotAvailableYet();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.locations(tenantId) });
      toast.success(`${location.name} was deleted.`);
    },
    onError: (error) =>
      toast.error(
        error instanceof NotAvailableYet
          ? "Deleting locations isn't available yet. It's coming soon."
          : "This location couldn't be deleted. Move or remove its printers and connectors first, then try again.",
      ),
  });

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete ${location.name}?`}
      description="This removes the location from your shop. Its printers and connectors stop working there. This can't be undone."
      confirmLabel="Delete location"
      destructive
      requireText={location.name}
      onConfirm={() => remove.mutateAsync()}
    />
  );
}
