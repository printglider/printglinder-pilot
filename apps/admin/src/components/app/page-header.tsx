import type { ReactNode } from 'react';

/**
 * The top of every page: where it sits (`crumbs`), an optional drawing, the title with one line under it, and the
 * page's actions on the right. The actions wrap under the title on a narrow screen.
 */
export function PageHeader({
  title,
  description,
  actions,
  crumbs,
  media,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  crumbs?: ReactNode;
  media?: ReactNode;
}) {
  return (
    <header className="grid gap-1">
      {crumbs}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 items-center gap-4">
          {media}
          <div className="grid min-w-0 gap-2">
            <h1 className="title text-[28px] [overflow-wrap:anywhere] sm:text-[32px]">{title}</h1>
            {description ? <div className="text-muted-foreground max-w-3xl text-[15px]">{description}</div> : null}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}
