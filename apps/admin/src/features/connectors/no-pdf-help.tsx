'use client';

import type { DiscoveredPrinterResponse } from '@selfprint/api-contract';
import { CircleHelpIcon, ExternalLinkIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { printerSettingsUrl } from './connector-rules';

/**
 * Pilot: a found device that says it doesn't take PDF. Explains why it can't be added and what the shop can do,
 * with a link to the printer's own settings page on the shop's network (it only opens from a PC in the shop).
 */
export function NoPdfHelp({ device }: { device: DiscoveredPrinterResponse }) {
  const [open, setOpen] = useState(false);
  const settingsUrl = printerSettingsUrl(device.host);
  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <CircleHelpIcon aria-hidden />
        Why can&apos;t I add it?
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>This printer can&apos;t take PDF files yet</DialogTitle>
            <DialogDescription>
              PrintGlider sends every job as a PDF. When the connector asked {device.makeAndModel || device.name || 'this printer'} which formats it
              accepts, PDF wasn&apos;t on its list, so jobs sent to it would fail.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 text-sm">
            <p className="font-semibold">What you can do</p>
            <ol className="grid list-decimal gap-2 pl-5">
              <li>
                Open the printer&apos;s settings page from a PC in the shop, and look for a PDF option under the print or network settings. Many
                printers ship with it turned off; some call it &ldquo;PDF emulation&rdquo;.
              </li>
              <li>Turn it on and save. Some printers need a restart.</li>
              <li>Come back here and press &ldquo;Find printers&rdquo; again. If it now accepts PDF, you can add it.</li>
            </ol>
            <p className="text-muted-foreground">
              If the printer has no PDF option, it can&apos;t take PrintGlider orders yet. Support for printers without PDF is planned: write to us
              with the model.
            </p>
          </div>
          <DialogFooter>
            {settingsUrl ? (
              <Button asChild variant="outline">
                <a href={settingsUrl} target="_blank" rel="noreferrer noopener">
                  <ExternalLinkIcon aria-hidden />
                  Open printer settings
                  <span className="font-mono text-xs">{device.host}</span>
                </a>
              </Button>
            ) : (
              <span className="text-muted-foreground mr-auto text-sm">
                Printer address: <span className="font-mono text-xs">{device.host}</span>
              </span>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
