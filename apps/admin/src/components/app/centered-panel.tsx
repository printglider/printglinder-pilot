import type { ReactNode } from 'react';
import { BrandMark } from '@/components/art/glyphs';

/** One column in the middle of the screen: sign-in, choosing a shop, and pages that can't show a shop. */
export function CenteredPanel({ title, description, children }: { title: ReactNode; description?: ReactNode; children?: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-start justify-center px-4 pt-[14vh] pb-10">
      <div className="grid w-full max-w-md gap-6">
        <div className="flex items-center gap-2.5">
          <BrandMark />
          <span className="title text-lg">PrintGlider</span>
        </div>
        <div className="grid gap-2">
          <h1 className="title text-[28px]">{title}</h1>
          {description ? <p className="text-muted-foreground">{description}</p> : null}
        </div>
        {children ? <div className="grid gap-4">{children}</div> : null}
      </div>
    </main>
  );
}
