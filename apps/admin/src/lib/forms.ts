import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import type { z } from 'zod';
import type { FieldIssue } from './api/client';

/**
 * Forms validate with the contract's own Zod schemas (D-121), so the browser and the API apply the same rules.
 * The contract's messages ("two capital letters, e.g. FL") are kept; the generic ones Zod writes for lengths, numbers
 * and emails are replaced by plain sentences.
 */
export function friendlyIssue(issue: z.core.$ZodRawIssue): string | undefined {
  switch (issue.code) {
    case 'too_small': {
      const min = Number(issue.minimum);
      if (issue.origin === 'string') return min <= 1 ? 'Required.' : `Must be at least ${min} characters.`;
      if (issue.origin === 'array') return `Choose at least ${min}.`;
      return `Must be ${min} or more.`;
    }
    case 'too_big': {
      const max = Number(issue.maximum);
      if (issue.origin === 'string') return `Must be at most ${max} characters.`;
      if (issue.origin === 'array') return `At most ${max}.`;
      return `Must be ${max} or less.`;
    }
    case 'invalid_type':
      if (issue.expected === 'number' || issue.expected === 'int') return 'Enter a whole number.';
      return issue.input === undefined || issue.input === null ? 'Required.' : 'Not valid.';
    case 'invalid_format':
      return issue.format === 'email' ? 'Enter a valid email address.' : undefined;
    default:
      return undefined;
  }
}

/** Options for zodResolver: plain sentences for generic issues. */
export const FORM_ZOD_OPTIONS = { error: friendlyIssue } as const;

/**
 * Only what the person changed, for a PATCH (D-116, D-117): fields left alone are not sent, so an untouched field
 * can't trip a rule it didn't change (moving the location of a printer, for example).
 */
export function pickDirty<T extends Record<string, unknown>>(values: T, dirty: Partial<Record<keyof T, unknown>>): Partial<T> {
  const changed: Partial<T> = {};
  for (const key of Object.keys(values) as (keyof T)[]) {
    if (dirty[key]) changed[key] = values[key];
  }
  return changed;
}

/** "" in an optional text input means "no value": null for the API. */
export function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * A 400 VALIDATION_FAILED from the API names the fields (`issues[].path`). The browser already checked the same
 * schema, so this only happens if the rules drifted: mark the fields, without the API's developer text.
 */
export function markServerIssues<T extends FieldValues>(issues: readonly FieldIssue[], fields: readonly Path<T>[], setError: UseFormSetError<T>): boolean {
  let marked = false;
  for (const issue of issues) {
    const field = fields.find((name) => name === issue.path);
    if (field) {
      setError(field, { type: 'server', message: 'Not valid.' });
      marked = true;
    }
  }
  return marked;
}
