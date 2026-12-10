'use client';

import { AlertCircleIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { errorText, type ErrorText } from '@/lib/api/error-messages';
import { cn } from '@/lib/utils';

/** A problem said in one line, in red, with an optional action after it: a line, not a box. */
export function ErrorLine({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string | undefined }) {
  return (
    <div role="alert" className={cn('text-destructive flex flex-wrap items-center gap-x-3 gap-y-2 text-sm', className)}>
      <AlertCircleIcon className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1">{children}</span>
      {action}
    </div>
  );
}

/** Shows what went wrong, chosen by the error's `code` (D-136). Never the API's `message`. */
export function ErrorAlert<C extends string>({
  error,
  describe,
  onRetry,
  className,
}: {
  error: unknown;
  describe?: (code: C) => ErrorText;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <ErrorLine
      className={className}
      action={
        onRetry ? (
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        ) : null
      }
    >
      {errorText(error, describe)}
    </ErrorLine>
  );
}
