'use client';

import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { ERROR_TEXT } from '@/lib/api/error-messages';
import { contractHasDelete, pendingDelete, type PendingDeleteKind, type PendingDeleteParams } from '@/lib/api/pending-delete';
import { useAdminSession } from '@/lib/auth';
import { ConfirmDialog, ConsequenceList } from './confirm-dialog';
import { OWNER_ONLY_TEXT } from './owner-only';

/**
 * Deletes a location or a printer after its name is typed (D-155), with what goes with it said first. While the
 * contract has no route for it, it says so as it opens, and what deleting will do. A refusal keeps it open with the
 * reason.
 */
export function PendingDeleteDialog<K extends PendingDeleteKind>({
  kind,
  params,
  name,
  description,
  consequences,
  busyText,
  invalidate,
  onDeleted,
  open,
  onOpenChange,
}: {
  kind: K;
  params: PendingDeleteParams[K];
  name: string;
  description: string;
  consequences: readonly ReactNode[];
  /** What a 409 means: what still uses it, and what to do first. */
  busyText: string;
  /** The lists that change when it goes. */
  invalidate: readonly QueryKey[];
  /** Runs before the lists refresh, so a page about it can leave first. */
  onDeleted?: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { getToken, signOut } = useAdminSession();
  const queryClient = useQueryClient();
  const notYet = `Deleting ${kind}s isn't available yet. It's coming soon.`;

  if (!contractHasDelete(kind)) {
    return (
      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{`Delete ${name}?`}</AlertDialogTitle>
            <AlertDialogDescription>{notYet}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-2 text-sm">
            <p className="text-muted-foreground">When it is, you&apos;ll type its name to confirm, and:</p>
            <ConsequenceList items={consequences} />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>OK</AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }

  async function remove() {
    // A 401 signs out, as every other call does (D-156).
    const result = await pendingDelete(kind, params, { getToken, onUnauthorized: signOut });
    if (result.outcome === 'deleted' || result.outcome === 'already-gone') {
      onDeleted?.();
      await Promise.all(invalidate.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      toast.success(result.outcome === 'deleted' ? `${name} was deleted.` : `${name} was already deleted.`);
      return;
    }
    if (result.outcome === 'not-available-yet') {
      // The contract has it, but this API doesn't yet: an API deployed before its contract.
      toast.error(notYet);
      return;
    }
    toast.error(
      result.status === 401
        ? ERROR_TEXT.sessionExpired
        : result.status === 403
          ? OWNER_ONLY_TEXT
          : result.status === 409
            ? busyText
            : result.status === 0
              ? ERROR_TEXT.network
              : `This ${kind} couldn't be deleted. Try again in a moment.`,
    );
    // Keeps the dialog open (ConfirmDialog): the person can retry or cancel.
    throw new Error(`delete refused: ${result.status}`);
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Delete ${name}?`}
      description={description}
      confirmLabel={`Delete ${kind}`}
      destructive
      requireText={name}
      onConfirm={remove}
    >
      <ConsequenceList items={consequences} />
    </ConfirmDialog>
  );
}
