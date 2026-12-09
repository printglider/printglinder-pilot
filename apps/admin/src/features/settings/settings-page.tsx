'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { LocationCreateBody, LocationPatchBody, ShopPatchBody, type LocationResponse, type ShopResponse } from '@selfprint/api-contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PencilIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { ErrorAlert } from '@/components/app/error-alert';
import { TextField } from '@/components/app/form-fields';
import { PageSkeleton } from '@/components/app/loading';
import { OWNER_ONLY_TEXT, OwnerOnly } from '@/components/app/owner-only';
import { PageHeader } from '@/components/app/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { useApi } from '@/lib/api/api-provider';
import { isApiRequestError } from '@/lib/api/client';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { FORM_ZOD_OPTIONS, markServerIssues, pickDirty } from '@/lib/forms';
import { SHOP_STATUS_LABEL } from '@/lib/labels';
import { useShop, useCanManage } from '../shops/shop-context';
import { updateLocationError } from './settings-errors';
import { useLocations } from './use-locations';

/** The shop (name, contact email) and its locations (D-116). STAFF reads; only the OWNER changes (D-115). */
export function SettingsPage() {
  const { tenantId } = useShop();
  const api = useApi();
  const shop = useQuery({ queryKey: queryKeys.shop(tenantId), queryFn: ({ signal }) => api('getShop', { params: { tenantId }, signal }) });

  return (
    <div className="grid gap-6">
      <PageHeader title="Settings" />
      {shop.isPending ? <PageSkeleton rows={1} /> : null}
      {shop.isError ? <ErrorAlert error={shop.error} onRetry={() => void shop.refetch()} /> : null}
      {shop.data ? <ShopForm shop={shop.data} /> : null}
      <Locations />
    </div>
  );
}

const SHOP_FIELDS = ['name', 'notificationEmail'] as const;

function ShopForm({ shop }: { shop: ShopResponse }) {
  const { tenantId } = useShop();
  const canManage = useCanManage();
  const api = useApi();
  const queryClient = useQueryClient();
  const form = useForm({
    resolver: zodResolver(ShopPatchBody, FORM_ZOD_OPTIONS),
    values: { name: shop.name, notificationEmail: shop.notificationEmail },
  });

  const save = useMutation({
    mutationFn: (body: ShopPatchBody) => api('updateShop', { params: { tenantId }, body }),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.shop(tenantId), updated);
      // The shop's name is also in /admin/me (menu and shop switcher).
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      toast.success('Changes saved.');
    },
    onError: (error) => {
      if (isApiRequestError(error) && markServerIssues(error.issues, SHOP_FIELDS, form.setError)) return;
      toast.error(errorText(error));
    },
  });

  const submit = form.handleSubmit((values) => save.mutate(pickDirty(values, form.formState.dirtyFields)));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Shop <Badge variant="secondary">{SHOP_STATUS_LABEL[shop.status]}</Badge>
        </CardTitle>
        <CardDescription>
          Plan: {shop.plan.name}. The plan and the payment provider are managed by Self Print.
        </CardDescription>
      </CardHeader>
      <Form {...form}>
        <form onSubmit={submit} className="grid gap-6">
          <CardContent className="grid gap-4 md:grid-cols-2">
            <TextField control={form.control} name="name" label="Shop name" disabled={!canManage} autoComplete="organization" />
            <TextField
              control={form.control}
              name="notificationEmail"
              label="Contact email"
              description="Self Print uses it to contact the shop."
              type="email"
              autoComplete="email"
              disabled={!canManage}
            />
          </CardContent>
          <CardFooter className="justify-end gap-2">
            {canManage ? (
              <Button type="submit" disabled={!form.formState.isDirty || save.isPending}>
                {save.isPending ? 'Saving…' : 'Save changes'}
              </Button>
            ) : (
              <p className="text-muted-foreground text-sm">{OWNER_ONLY_TEXT}</p>
            )}
          </CardFooter>
        </form>
      </Form>
    </Card>
  );
}

function Locations() {
  const { tenantId } = useShop();
  const locations = useLocations(tenantId);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Locations</CardTitle>
        <CardDescription>Where the printers are. The sales tax depends on the state and the county.</CardDescription>
        <div data-slot="card-action">
          <OwnerOnly>
            {(allowed) =>
              allowed ? (
                <LocationDialog
                  trigger={
                    <Button size="sm">
                      <PlusIcon />
                      Add location
                    </Button>
                  }
                />
              ) : (
                <Button size="sm" disabled>
                  <PlusIcon />
                  Add location
                </Button>
              )
            }
          </OwnerOnly>
        </div>
      </CardHeader>
      <CardContent className="grid gap-3">
        {locations.isError ? <ErrorAlert error={locations.error} onRetry={() => void locations.refetch()} /> : null}
        {locations.data?.length === 0 ? <p className="text-muted-foreground text-sm">No locations yet.</p> : null}
        {locations.data?.map((location) => <LocationRow key={location.id} location={location} />)}
      </CardContent>
    </Card>
  );
}

function LocationRow({ location }: { location: LocationResponse }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 rounded-md border p-3 text-sm">
      <div className="grid gap-0.5">
        <span className="font-medium">{location.name}</span>
        <span className="text-muted-foreground">
          {location.address}, {location.city}, {location.state} {location.zip}
        </span>
        <span className="text-muted-foreground">
          {location.county} County · {location.timezone}
        </span>
      </div>
      <OwnerOnly>
        {(allowed) =>
          allowed ? (
            <LocationDialog
              location={location}
              trigger={
                <Button variant="outline" size="sm">
                  <PencilIcon />
                  Edit
                </Button>
              }
            />
          ) : (
            <Button variant="outline" size="sm" disabled>
              <PencilIcon />
              Edit
            </Button>
          )
        }
      </OwnerOnly>
    </div>
  );
}

const LOCATION_FIELDS = ['name', 'address', 'city', 'state', 'zip', 'county', 'timezone'] as const;

/** Add a location, or change one (only the fields that changed are sent). */
function LocationDialog({ trigger, location }: { trigger: React.ReactNode; location?: LocationResponse }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{location ? 'Edit location' : 'Add location'}</DialogTitle>
          <DialogDescription>The sales tax depends on the state and the county: check them.</DialogDescription>
        </DialogHeader>
        {open ? <LocationForm {...(location ? { location } : {})} onDone={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function LocationForm({ location, onDone }: { location?: LocationResponse; onDone: () => void }) {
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
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.locations(tenantId) });
      toast.success(location ? 'Location saved.' : 'Location added.');
      onDone();
    },
    onError: (error) => {
      if (isApiRequestError(error) && markServerIssues(error.issues, LOCATION_FIELDS, form.setError)) return;
      toast.error(errorText(error, updateLocationError));
    },
  });

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit((values) => save.mutate(values as typeof defaults))} className="grid gap-4">
        <TextField control={form.control} name="name" label="Name" placeholder="Brickell" />
        <TextField control={form.control} name="address" label="Address" autoComplete="street-address" />
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField control={form.control} name="city" label="City" autoComplete="address-level2" />
          <TextField control={form.control} name="state" label="State" description="Two letters, e.g. FL." maxLength={2} autoComplete="address-level1" />
          <TextField control={form.control} name="zip" label="ZIP code" inputMode="numeric" autoComplete="postal-code" />
        </div>
        <TextField control={form.control} name="county" label="County" description="e.g. Miami-Dade. The sales tax depends on it." />
        <TextField control={form.control} name="timezone" label="Time zone" description="e.g. America/New_York." />
        <DialogFooter>
          <Button type="submit" disabled={save.isPending || (location !== undefined && !form.formState.isDirty)}>
            {save.isPending ? 'Saving…' : location ? 'Save changes' : 'Add location'}
          </Button>
        </DialogFooter>
      </form>
    </Form>
  );
}
