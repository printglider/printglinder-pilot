'use client';

import { ChevronDownIcon, DownloadIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { CONNECTOR_DOWNLOADS } from './downloads';

/** "Download" with the installer for each system: one button, so the header stays short. */
export function DownloadMenu({ variant = 'outline', size }: { variant?: 'outline' | 'default'; size?: 'sm' }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={variant} size={size}>
          <DownloadIcon aria-hidden />
          Download
          <ChevronDownIcon className="opacity-60" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {CONNECTOR_DOWNLOADS.map((download) => (
          <DropdownMenuItem key={download.system} asChild>
            <a href={download.href} download>
              For {download.system}
              <span className="text-muted-foreground ml-auto text-xs">{download.file}</span>
            </a>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
