'use client';

import { AlertCircleIcon } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { errorText, type ErrorText } from '@/lib/api/error-messages';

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
    <Alert variant="destructive" className={className}>
      <AlertCircleIcon />
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        <span>{errorText(error, describe)}</span>
        {onRetry ? (
          <Button variant="outline" size="sm" onClick={onRetry}>
            Try again
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
