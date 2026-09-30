import type { ReactNode } from 'react';

interface PagePlaceholderProps {
  title: string;
  /** Wireframe id from the Epic 1 spec, e.g. "WF-01". */
  wireframe?: string;
  children?: ReactNode;
}

/** Temporary page body until the real screen is built. */
export function PagePlaceholder({ title, wireframe, children }: PagePlaceholderProps) {
  return (
    <section className="flex flex-col gap-3">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {wireframe && <p className="text-sm text-slate-500">Screen {wireframe} – coming soon.</p>}
      {children}
    </section>
  );
}
