import type { ReactNode } from 'react';

/** Pilot: a numbered step inside a page, so each screen reads top to bottom in the order things are set up. */
export function StepSection({ step, title, description, children }: { step: number; title: string; description?: string; children: ReactNode }) {
  return (
    <section data-slot="step" className="grid gap-4">
      <div className="flex items-start gap-3">
        <span className="bg-primary text-primary-foreground grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold">{step}</span>
        <div className="grid gap-0.5">
          <h2 className="text-base font-semibold tracking-tight">{title}</h2>
          {description ? <p className="text-muted-foreground text-sm">{description}</p> : null}
        </div>
      </div>
      <div className="grid gap-6 ">{children}</div>
    </section>
  );
}
