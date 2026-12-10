import { describe, expect, it } from 'vitest';
import { countOf, formatAgo, formatCents, formatCountdown, formatUpdated, formatWhen, listInWords } from './format';

describe('format', () => {
  it('says how long ago a PC was seen', () => {
    const now = new Date(2026, 11, 10, 15, 0).getTime();
    expect(formatAgo(new Date(now - 20_000).toISOString(), now)).toBe('just now');
    expect(formatAgo(new Date(now - 60_000).toISOString(), now)).toBe('1 minute ago');
    expect(formatAgo(new Date(now - 42 * 60_000).toISOString(), now)).toBe('42 minutes ago');
    expect(formatAgo(new Date(2026, 11, 10, 9, 58).toISOString(), now)).toMatch(/^today at 9:58\sAM$/);
    expect(formatAgo(new Date(2026, 11, 9, 14, 47).toISOString(), now)).toMatch(/^yesterday at 2:47\sPM$/);
    expect(formatAgo(new Date(2026, 11, 8, 14, 47).toISOString(), now)).toMatch(/^on Dec 8 at 2:47\sPM$/);
  });

  it('joins names the way a sentence does', () => {
    expect(listInWords([])).toBe('');
    expect(listInWords(['Brickell'])).toBe('Brickell');
    expect(listInWords(['Brickell', 'Coral Gables'])).toBe('Brickell and Coral Gables');
    expect(listInWords(['Brickell', 'Coral Gables', 'Doral'])).toBe('Brickell, Coral Gables and Doral');
  });

  it('counts in words', () => {
    expect(countOf(1, 'printer', 'printers')).toBe('1 printer');
    expect(countOf(0, 'printer', 'printers')).toBe('0 printers');
  });

  it('shows cents as dollars', () => {
    expect(formatCents(15)).toBe('$0.15');
    expect(formatCents(1200)).toBe('$12.00');
  });

  it('counts down as m:ss and never below zero', () => {
    expect(formatCountdown(15 * 60_000)).toBe('15:00');
    expect(formatCountdown(59_001)).toBe('1:00');
    expect(formatCountdown(5_000)).toBe('0:05');
    expect(formatCountdown(-3_000)).toBe('0:00');
  });

  it('says when an order came in, relative to today in the local time zone', () => {
    const now = new Date(2026, 11, 10, 15, 0).getTime();
    expect(formatWhen(new Date(2026, 11, 10, 9, 58).toISOString(), now)).toMatch(/^Today, 9:58\sAM$/);
    expect(formatWhen(new Date(2026, 11, 9, 14, 47).toISOString(), now)).toMatch(/^Yesterday, 2:47\sPM$/);
    expect(formatWhen(new Date(2026, 11, 8, 14, 47).toISOString(), now)).toMatch(/^Dec 8, 2:47\sPM$/);
  });

  it('says how fresh the page is', () => {
    const now = new Date(2026, 11, 10, 15, 0).getTime();
    expect(formatUpdated(0, now)).toBe('');
    expect(formatUpdated(now - 20_000, now)).toBe('Updated a few seconds ago');
    expect(formatUpdated(now - 60_000, now)).toBe('Updated 1 minute ago');
    expect(formatUpdated(now - 5 * 60_000, now)).toBe('Updated 5 minutes ago');
    expect(formatUpdated(now - 2 * 3_600_000, now)).toMatch(/^Updated at 1:00\sPM$/);
  });
});
