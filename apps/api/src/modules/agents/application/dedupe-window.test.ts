import { describe, expect, it } from 'vitest';
import { DedupeWindow } from './dedupe-window.js';

describe('DedupeWindow', () => {
  it('remembers the last N ids and forgets the oldest', () => {
    const w = new DedupeWindow(3);
    for (const id of ['a', 'b', 'c']) w.add(id);
    expect(w.has('a')).toBe(true);
    w.add('d');
    expect(w.has('a')).toBe(false);
    expect(['b', 'c', 'd'].every((id) => w.has(id))).toBe(true);
  });

  it('adding a known id again does not push others out', () => {
    const w = new DedupeWindow(2);
    w.add('a');
    w.add('b');
    w.add('b');
    expect(w.has('a')).toBe(true);
  });
});
