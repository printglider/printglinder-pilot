'use client';

import { useId, useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Asks before anything that moves money, stops a sticker, a printer or a connector working, or can't be undone
 * (D-113, D-118, D-119). The dialog stays open while the action runs and closes only when it succeeds.
 *
 * Opened by its `trigger`, or controlled with `open` and `onOpenChange` (a menu item, a switch). `requireText`: the
 * confirm button stays off until that text is typed, for what can't be undone at all.
 */
export function ConfirmDialog({
  trigger,
  open: openProp,
  onOpenChange,
  title,
  description,
  children,
  confirmLabel,
  destructive = false,
  requireText,
  onConfirm,
}: {
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: ReactNode;
  description: ReactNode;
  /** More than one sentence: consequences as a list, a note. Goes between the description and the buttons. */
  children?: ReactNode;
  confirmLabel: ReactNode;
  destructive?: boolean;
  requireText?: string;
  /** Resolves when done; a rejection keeps the dialog open (the caller shows the error). */
  onConfirm: () => Promise<unknown>;
}) {
  const [openState, setOpenState] = useState(false);
  const [pending, setPending] = useState(false);
  const [typed, setTyped] = useState('');
  const inputId = useId();
  const open = openProp ?? openState;
  const typedOk = requireText === undefined || typed.trim() === requireText.trim();

  function setOpen(next: boolean) {
    if (pending) return;
    if (!next) setTyped('');
    setOpenState(next);
    onOpenChange?.(next);
  }

  async function confirm() {
    if (!typedOk) return;
    setPending(true);
    try {
      await onConfirm();
      setTyped('');
      setOpenState(false);
      onOpenChange?.(false);
    } catch {
      // The caller already showed why; the person can retry or cancel.
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      {trigger ? <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger> : null}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        {requireText !== undefined ? (
          <div className="grid gap-2">
            <Label htmlFor={inputId}>
              Type <span className="font-semibold">{requireText}</span> to confirm
            </Label>
            <Input id={inputId} value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} />
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button variant={destructive ? 'destructive' : 'default'} disabled={pending || !typedOk} onClick={confirm}>
            {pending ? 'Working…' : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Consequences under a confirmation's question, one per line. */
export function ConsequenceList({ items }: { items: readonly ReactNode[] }) {
  return (
    <ul className="grid list-disc gap-1.5 pl-5 text-sm">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}
