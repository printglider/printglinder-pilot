import { cn } from '@/lib/utils';

/** At most this many segments; beyond that each segment stands for a share of the total. */
const MAX_SEGMENTS = 12;

/** How many segments a gauge has, and how many of them are filled, for `value` of `total`. */
export function gaugeSegments(value: number, total: number): { segments: number; filled: number } {
  if (total <= 0) return { segments: 1, filled: 0 };
  const segments = Math.min(total, MAX_SEGMENTS);
  const share = Math.min(Math.max(value, 0), total) / total;
  return { segments, filled: Math.round(share * segments) };
}

/** "2 of 4" drawn as segments that fill from the left. Decorative: the number beside it says the same in words. */
export function Gauge({ value, total }: { value: number; total: number }) {
  const { segments, filled } = gaugeSegments(value, total);
  return (
    <span aria-hidden className="my-1 flex w-full max-w-[200px] gap-1">
      {Array.from({ length: segments }, (_, i) => (
        <i
          key={i}
          className={cn('h-1.5 flex-1 rounded-full', i < filled ? 'bg-primary animate-fill origin-left' : 'bg-border')}
          style={i < filled ? { animationDelay: `${i * 80}ms` } : undefined}
        />
      ))}
    </span>
  );
}
