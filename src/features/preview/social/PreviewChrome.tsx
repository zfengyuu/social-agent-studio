import type { ReactNode } from "react";
import { PreviewNotice } from "@/features/preview/PreviewNotice";

export function PreviewPage({
  eyebrow,
  title,
  description,
  featureIds,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  featureIds: readonly string[];
  children: ReactNode;
}) {
  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6">
      <header className="flex flex-wrap items-start justify-between gap-5">
        <div className="max-w-3xl">
          <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">{eyebrow}</p>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-5 text-muted-foreground">{description}</p>
        </div>
      </header>
      <PreviewNotice featureIds={featureIds} />
      {children}
    </main>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{children}</p>;
}

export function PreviewPanel({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <section className={`rounded-2xl border bg-card ${className}`}>{children}</section>;
}

export function UnavailableMessage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="flex min-h-52 flex-col items-center justify-center px-6 py-10 text-center">
      <span className="mb-4 flex size-11 items-center justify-center rounded-2xl border bg-muted/50 text-muted-foreground" aria-hidden="true">
        <span className="size-2 rounded-full bg-muted-foreground/50" />
      </span>
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-1 max-w-sm text-sm leading-6 text-muted-foreground">{description}</p>
    </div>
  );
}
