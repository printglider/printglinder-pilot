/**
 * How money and dates read on screen. English (US) only (D-139). Money arrives in integer cents (D-007); dividing
 * here is only for display, never for a calculation.
 */

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatCents(cents: number): string {
  return USD.format(cents / 100);
}

/** "a", "a and b", "a, b and c": names or reasons inside a sentence. */
export function listInWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;
}

/** "1 printer", "3 printers". */
export function countOf(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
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

const LONG_DATE = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const DATE = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' });

/** "Thursday, December 10": today at the top of the overview. */
export function formatLongDate(date: Date): string {
  return LONG_DATE.format(date);
}

/** "November 28, 2026": when something was added. */
export function formatDate(iso: string): string {
  return DATE.format(new Date(iso));
}

/** A countdown as m:ss ("14:59", "0:05"); never negative. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

const SHORT_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const DAY_MS = 86_400_000;

/** Days since 1970 in the browser's time zone: "today" is the shop person's today. */
const localDay = (date: Date) => Math.floor((date.getTime() - date.getTimezoneOffset() * 60_000) / DAY_MS);

/** "Today, 9:58 AM", "Yesterday, 2:47 PM", "Dec 8, 2:47 PM": when an order came in. */
export function formatWhen(iso: string, now: number): string {
  const date = new Date(iso);
  const time = TIME.format(date);
  const days = localDay(new Date(now)) - localDay(date);
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  return `${SHORT_DAY.format(date)}, ${time}`;
}

/** "just now", "3 minutes ago", "today at 9:58 AM", "yesterday at 2:47 PM", "on Dec 8 at 2:47 PM": when a PC was last seen. */
export function formatAgo(iso: string, now: number): string {
  const date = new Date(iso);
  const minutes = Math.floor((now - date.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const time = TIME.format(date);
  const days = localDay(new Date(now)) - localDay(date);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `yesterday at ${time}`;
  return `on ${SHORT_DAY.format(date)} at ${time}`;
}

/** "Updated a few seconds ago", "Updated 3 minutes ago", "Updated at 9:58 AM". Empty before the first update. */
export function formatUpdated(updatedAt: number, now: number): string {
  if (updatedAt <= 0) return '';
  const minutes = Math.floor((now - updatedAt) / 60_000);
  if (minutes < 1) return 'Updated a few seconds ago';
  if (minutes < 60) return `Updated ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  return `Updated at ${TIME.format(new Date(updatedAt))}`;
}
