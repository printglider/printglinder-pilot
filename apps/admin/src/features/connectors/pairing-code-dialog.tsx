'use client';

import type { PairingCodeResponse } from '@selfprint/api-contract';
import { CopyIcon, TriangleAlertIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { formatTime } from '@/lib/format';

/**
 * The pairing code, shown ONCE (D-091, D-118): the API keeps only its hash. It lives in this component's state and
 * is gone when the dialog closes; it never enters the query cache or the URL.
 */
export function PairingCodeDialog({ pairing, onClose }: { pairing: PairingCodeResponse | null; onClose: () => void }) {
  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      toast.success('Copied to the clipboard.');
    } catch {
      toast.error("Couldn't copy. Select the code and copy it by hand.");
    }
  }

  return (
    <Dialog open={pairing !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent onInteractOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Your pairing code</DialogTitle>
          <DialogDescription>
            Type this code in the PrintGlider Connector on the shop&apos;s PC. It works once
            {pairing ? ` and expires at ${formatTime(pairing.expiresAt)}` : ''}.
          </DialogDescription>
        </DialogHeader>
        {pairing ? (
          <>
            <p className="bg-muted rounded-md py-4 text-center font-mono text-3xl font-semibold tracking-[0.3em] select-all" aria-label="Pairing code">
              {pairing.pairingCode}
            </p>
            <Alert variant="warning">
              <TriangleAlertIcon />
              <AlertDescription>It won&apos;t be shown again. If you lose it, ask for a new code.</AlertDescription>
            </Alert>
            <DialogFooter>
              <Button variant="outline" onClick={() => void copy(pairing.pairingCode)}>
                <CopyIcon />
                Copy code
              </Button>
              <Button onClick={onClose}>Done</Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
