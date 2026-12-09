/**
 * How money and dates read on screen. English (US) only (D-139). Money arrives in integer cents (D-007); dividing
 * here is only for display, never for a calculation.
 */

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatCents(cents: number): string {
  return USD.format(cents / 100);
}

/**
 * Dates in the browser's time zone: the admin is used at the shop, so that is the shop's time.
 * The data arrives after the page loads, so the server never renders a date and there is no hydration mismatch.
 */
const DATE_TIME = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });
const TIME = new Intl.DateTimeFormat('en-US', { timeStyle: 'short' });

export function formatDateTime(iso: string): string {
  return DATE_TIME.format(new Date(iso));
}

export function formatTime(iso: string): string {
  return TIME.format(new Date(iso));
}
