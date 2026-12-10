'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { ShopPatchBody, type ShopResponse } from '@selfprint/api-contract';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PencilIcon } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useForm, useWatch, type Control } from 'react-hook-form';
import { toast } from 'sonner';
import { ErrorAlert } from '@/components/app/error-alert';
import { TextField } from '@/components/app/form-fields';
import { PageSkeleton } from '@/components/app/loading';
import { OwnerOnly } from '@/components/app/owner-only';
import { PageHeader } from '@/components/app/page-header';
import { StatusDot } from '@/components/app/status-dot';
import { CustomerPhone } from '@/components/art/scenes';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { useApi } from '@/lib/api/api-provider';
import { isApiRequestError } from '@/lib/api/client';
import { errorText } from '@/lib/api/error-messages';
import { queryKeys } from '@/lib/api/query-keys';
import { countOf, listInWords } from '@/lib/format';
import { FORM_ZOD_OPTIONS, markServerIssues } from '@/lib/forms';
import { ROLE_ACCESS_TEXT, SHOP_STATUS_LABEL } from '@/lib/labels';
import { locationsPath } from '@/lib/routes';
import { SHOP_STATUS_TONE } from '@/lib/status-tones';
import { usePrinters } from '../printers/use-printers';
import { useMe } from '../shops/use-me';
import { useShop } from '../shops/shop-context';
import { useLocations } from '../locations/use-locations';

/**
 * The company profile (D-116): what customers see of the shop and how PrintGlider reaches it, one row each, with a
 * phone showing the shop as customers see it. Each change opens a dialog; STAFF reads, only the OWNER edits (D-115).
 */
export function SettingsPage() {
  const { tenantId } = useShop();
  const api = useApi();
  const shop = useQuery({ queryKey: queryKeys.shop(tenantId), queryFn: ({ signal }) => api('getShop', { params: { tenantId }, signal }) });

  return (
    <>
      <PageHeader title="Company profile" description="How your shop shows up for customers, and how PrintGlider reaches you." />
      {shop.isPending ? <PageSkeleton rows={2} /> : null}
      {shop.isError ? <ErrorAlert error={shop.error} onRetry={() => void shop.refetch()} /> : null}
      {shop.data ? <CompanyProfile shop={shop.data} /> : null}
    </>
  );
}

type ShopField = 'name' | 'notificationEmail';

const FIELDS: Record<ShopField, { title: string; label: string; hint: string; type: 'text' | 'email'; autoComplete: string; saved: (value: string) => string }> = {
  name: {
    title: 'Shop name',
    label: 'Name',
    hint: 'Customers see it when they scan a QR code.',
    type: 'text',
    autoComplete: 'organization',
    saved: () => 'Saved. Customers see the new name on their next scan.',
  },
  notificationEmail: {
    title: 'Notification email',
    label: 'Email',
    hint: 'Where PrintGlider sends you notices. Use an inbox someone at the shop reads every day.',
    type: 'email',
    autoComplete: 'email',
    saved: (email) => `Saved. Notices now go to ${email}.`,
  },
};

const SHOP_FIELDS = ['name', 'notificationEmail'] as const;

function CompanyProfile({ shop }: { shop: ShopResponse }) {
  const { tenantId, role } = useShop();
  const me = useMe();
  const locations = useLocations(tenantId);
  const printers = usePrinters(tenantId);
  const [editing, setEditing] = useState<ShopField | null>(null);
  const names = (locations.data ?? []).map((location) => location.name);
  // The phone shows the first printer, as a customer scanning its sticker would see the page.
  const printer = printers.data?.[0];

  const edit = (field: ShopField) => (
    <OwnerOnly>
      {(allowed) => (
        <Button variant="outline" disabled={!allowed} onClick={() => setEditing(field)} aria-label={`Edit ${FIELDS[field].title.toLowerCase()}`}>
          <PencilIcon aria-hidden />
          Edit
        </Button>
      )}
    </OwnerOnly>
  );

  return (
    <div className="flex flex-wrap items-start gap-x-16 gap-y-10">
      <ul aria-label="Shop details" className="border-border min-w-0 flex-[1_1_520px] border-t">
        <ProfileRow label="Shop name" value={shop.name} note={FIELDS.name.hint} action={edit('name')} />
        <ProfileRow label="Notification email" value={shop.notificationEmail} note="Where PrintGlider sends you notices." action={edit('notificationEmail')} />
        <ProfileRow
          label="Plan"
          value={
            <span className="inline-flex flex-wrap items-center gap-x-2.5">
              {shop.plan.name}
              <span className="text-ink-soft inline-flex items-center gap-1.5 text-[13px] font-medium">
                <StatusDot tone={SHOP_STATUS_TONE[shop.status]} />
                {SHOP_STATUS_LABEL[shop.status]}
              </span>
            </span>
          }
          note="Set by PrintGlider."
        />
        <ProfileRow
          label="Locations"
          value={locations.data ? (names.length === 0 ? 'None yet' : countOf(names.length, 'location', 'locations')) : '…'}
          note={names.length === 0 ? 'Add one to place its printers.' : `${listInWords(names)}.`}
          action={
            <Button asChild variant="outline">
              <Link href={locationsPath(tenantId)}>Manage</Link>
            </Button>
          }
        />
        <ProfileRow label="Your access" value={me.data?.user.email ?? '…'} note={ROLE_ACCESS_TEXT[role]} />
      </ul>

      <aside aria-label="What customers see" className="mx-auto grid justify-items-center gap-3">
        <CustomerPhone shopName={shop.name} place={printer ? `${printer.name}, ${printer.location.name}` : (names[0] ?? '')} />
        <p className="text-muted-foreground max-w-64 text-center text-[13px]">
          {printer ? `What customers see after they scan the QR code on ${printer.name}.` : 'What customers see after they scan a QR code.'}
        </p>
      </aside>

      {editing ? <ShopFieldDialog key={editing} shop={shop} field={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

/** One fact about the shop: its label, the value in bold with a line under it, and its action on the right. */
function ProfileRow({ label, value, note, action }: { label: string; value: ReactNode; note: string; action?: ReactNode }) {
  return (
    <li className="border-hairline grid min-h-[76px] grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 border-b py-3.5 sm:grid-cols-[11rem_minmax(0,1fr)_auto]">
      <span className="text-muted-foreground col-span-2 text-sm sm:col-span-1">{label}</span>
      <span className="grid min-w-0 gap-0.5">
        <strong className="font-semibold [overflow-wrap:anywhere]">{value}</strong>
        <span className="text-muted-foreground text-[13px]">{note}</span>
      </span>
      <span className="justify-self-end">{action}</span>
    </li>
  );
}

/** Changes one field of the shop (PATCH …/shop with only that field). The form exists only while the dialog is open. */
function ShopFieldDialog({ shop, field, onClose }: { shop: ShopResponse; field: ShopField; onClose: () => void }) {
  const { tenantId } = useShop();
  const api = useApi();
  const queryClient = useQueryClient();
  const text = FIELDS[field];
  const form = useForm({
    resolver: zodResolver(ShopPatchBody, FORM_ZOD_OPTIONS),
    defaultValues: field === 'name' ? { name: shop.name } : { notificationEmail: shop.notificationEmail },
  });

  const save = useMutation({
    mutationFn: (body: ShopPatchBody) => api('updateShop', { params: { tenantId }, body }),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.shop(tenantId), updated);
      // The shop's name is also in /admin/me (menu and shop switcher).
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      toast.success(text.saved(updated[field]));
      onClose();
    },
    onError: (error) => {
      if (isApiRequestError(error) && markServerIssues(error.issues, SHOP_FIELDS, form.setError)) return;
      toast.error(errorText(error));
    },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader>
          <DialogTitle>{text.title}</DialogTitle>
          <DialogDescription>{text.hint}</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit((body) => save.mutate(body))} className="grid gap-4">
            <TextField control={form.control} name={field} label={text.label} type={text.type} autoComplete={text.autoComplete} />
            {field === 'name' ? <NamePreview control={form.control} /> : null}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose} disabled={save.isPending}>
                Cancel
              </Button>
              <Button type="submit" disabled={!form.formState.isDirty || save.isPending}>
                {save.isPending ? 'Saving…' : 'Save'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** The new name as customers will read it, while it is typed. */
function NamePreview({ control }: { control: Control<ShopPatchBody> }) {
  const name = useWatch({ control, name: 'name' })?.trim();
  return (
    <p className="border-hairline flex flex-wrap items-baseline gap-x-2.5 border-y py-3 text-sm">
      <span className="text-muted-foreground text-[13px]">Customers will see</span>
      <strong className="title text-lg [overflow-wrap:anywhere]">{name || '—'}</strong>
    </p>
  );
}
