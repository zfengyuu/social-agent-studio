import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";

export function PreviewPage({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6">
      {children}
    </section>
  );
}

export function PreviewIntro({
  eyebrow,
  title,
  description,
  featureIds,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  featureIds: string[];
  action?: ReactNode;
}) {
  const { t } = useTranslation("intelligence");
  return (
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="max-w-3xl">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">{eyebrow}</p>
        <h1 className="mt-1.5 text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-5 text-muted-foreground">{description}</p>
        <div className="mt-3 flex flex-wrap gap-1.5" aria-label={t("primitives.owningFeatures")}>
          {featureIds.map((featureId) => (
            <Badge key={featureId} variant="secondary" className="h-5 rounded-md px-1.5 text-[10px]">{featureId}</Badge>
          ))}
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </header>
  );
}

export function SectionTitle({
  title,
  description,
  trailing,
}: {
  title: string;
  description?: string;
  trailing?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {trailing}
    </div>
  );
}

export function MutedLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="inline-flex items-center gap-2 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" href={href}>
      {children}<ArrowRight aria-hidden="true" className="size-4" />
    </a>
  );
}
