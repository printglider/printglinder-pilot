import { DomainError } from './domain-error.ts';

/**
 * Amount of US dollars expressed in cents. Always a non-negative safe integer.
 * The brand stops a plain `number` (e.g. a page count) from being passed where money is expected.
 */
export type Cents = number & { readonly __brand: 'Cents' };

/** Percentage in basis points: 1 bps = 0.01 %, 10_000 bps = 100 %. */
export type Bps = number & { readonly __brand: 'Bps' };

export const ZERO_CENTS = 0 as Cents;

export function cents(value: number): Cents {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new DomainError('INVALID_MONEY', `Money must be a non-negative integer of cents, got ${value}`);
  }
  return value as Cents;
}

export function bps(value: number): Bps {
  if (!Number.isInteger(value) || value < 0 || value > 10_000) {
    throw new DomainError('INVALID_BPS', `Basis points must be an integer in [0, 10000], got ${value}`);
  }
  return value as Bps;
}

export function addCents(...values: Cents[]): Cents {
  return cents(values.reduce<number>((sum, v) => sum + v, 0));
}

export function subtractCents(a: Cents, b: Cents): Cents {
  return cents(a - b);
}

export function multiplyCents(amount: Cents, factor: number): Cents {
  if (!Number.isInteger(factor) || factor < 0) {
    throw new DomainError('INVALID_MONEY', `Factor must be a non-negative integer, got ${factor}`);
  }
  return cents(amount * factor);
}

/**
 * Applies a percentage and rounds half up to the cent, using only integer arithmetic.
 * Example: 1_005 cents at 250 bps = 25.125 -> 25 cents; 1_010 at 250 bps = 25.25 -> 25; 1_020 -> 25.5 -> 26.
 */
export function percentOf(amount: Cents, rate: Bps): Cents {
  return cents(Math.floor((amount * rate + 5_000) / 10_000));
}

export function formatUsd(amount: Cents): string {
  const dollars = Math.floor(amount / 100);
  const rest = String(amount % 100).padStart(2, '0');
  return `$${dollars.toLocaleString('en-US')}.${rest}`;
}
