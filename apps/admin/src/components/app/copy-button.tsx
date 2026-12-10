'use client';

import { CheckIcon, CopyIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';

const COPIED_MS = 2000;

/**
 * Copies a value (an address, a code) and says so for two seconds, to the eye and to a screen reader. With
 * `children` it is a button with words ("Copy code"); without, an icon with `label` as its name.
 */
export function CopyButton({ text, label, children }: { text: string; label: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <>
      <Button
        type="button"
        variant={children ? 'outline' : 'ghost'}
        size={children ? 'default' : 'icon'}
        aria-label={children ? undefined : label}
        className={children ? undefined : '-my-2'}
        onClick={() =>
          void navigator.clipboard.writeText(text).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        {copied ? <CheckIcon className="text-success" aria-hidden /> : <CopyIcon aria-hidden />}
        {children}
      </Button>
      <span role="status" className="text-success-foreground text-[13px] font-semibold">
        {copied ? 'Copied' : ''}
      </span>
    </>
  );
}
