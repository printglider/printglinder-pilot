'use client';

import { useEffect, useState } from 'react';

/**
 * The current time, refreshed every `intervalMs`: for what changes with the clock alone (a pairing code that
 * expires, a countdown). One timer per component; it stops when the component goes away.
 */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
