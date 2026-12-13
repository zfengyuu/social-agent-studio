import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpRight, BarChart3, CalendarRange, FileSearch, MessageSquareText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewPage, PreviewPanel, SectionLabel } from "./PreviewChrome";

const ranges = ["7", "30", "90"] as const;
type Range = (typeof ranges)[number];

export default function AnalysisPreviewPage() {
  const { t } = useTranslation("social");
  const [range, setRange] = useState<Range>("30");
  const rangeLabel = t(`previews.analysis.ranges.days${range}`);
  const cards = [
    [BarChart3, "postPerformance"],
    [MessageSquareText, "customerQuestions"],
    [FileSearch, "sourceBackedInsights"],
  ] as const;

  return (
    <PreviewPage
      eyebrow={t("previews.analysis.eyebrow")}
      title={t("previews.analysis.title")}
      description={t("previews.analysis.description")}
      featureIds={["F04-03"]}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3.5">
        <div className="flex items-center gap-3"><div className="flex size-9 items-center justify-center rounded-lg bg-muted text-muted-foreground"><CalendarRange size={17} aria-hidden="true" /></div><div><p className="text-sm font-medium">{t("previews.analysis.reportingPeriod")}</p><p className="text-xs text-muted-foreground">{t("previews.analysis.rangeLocalOnly")}</p></div></div>
        <div className="flex gap-1 rounded-lg border p-1" aria-label={t("previews.analysis.rangeLabel")}>
          {ranges.map((item) => <Button key={item} type="button" size="sm" variant={range === item ? "secondary" : "ghost"} aria-pressed={range === item} onClick={() => setRange(item)}>{t(`previews.analysis.ranges.days${item}`)}</Button>)}
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {cards.map(([Icon, key]) => {
          const IconComponent = Icon;
          return <PreviewPanel key={key} className="p-3.5"><div className="flex items-center justify-between"><SectionLabel>{t(`previews.analysis.${key}`)}</SectionLabel><IconComponent className="size-4 text-muted-foreground" aria-hidden="true" /></div><p className="mt-2.5 text-lg font-semibold tracking-tight">{t("previews.analysis.noData")}</p><p className="mt-1 text-xs text-muted-foreground">{t("previews.analysis.waitingForSources")}</p></PreviewPanel>;
        })}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(18rem,0.75fr)]">
        <PreviewPanel className="overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4"><div><SectionLabel>{t("previews.analysis.performanceOverview")}</SectionLabel><h2 className="mt-1.5 text-base font-semibold">{t("previews.analysis.postTrends")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("previews.analysis.noConnectedData", { range: rangeLabel })}</p></div><Badge variant="outline">{t("previews.analysis.noMetricsLoaded")}</Badge></div>
          <div className="relative flex min-h-60 items-center justify-center overflow-hidden bg-muted/[0.08] p-6">
            <div className="pointer-events-none absolute inset-6 flex flex-col justify-between" aria-hidden="true">{[0, 1, 2, 3].map((line) => <span key={line} className="border-t border-dashed" />)}</div>
            <div className="relative max-w-sm text-center"><div className="mx-auto flex size-11 items-center justify-center rounded-xl border bg-card text-muted-foreground"><BarChart3 size={19} aria-hidden="true" /></div><h3 className="mt-4 text-sm font-semibold">{t("previews.analysis.insightsUnavailable")}</h3><p className="mt-1 text-sm leading-6 text-muted-foreground">{t("previews.analysis.noGeneratedMetrics")}</p></div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs text-muted-foreground"><span>{t("previews.analysis.metricsNeverEstimated")}</span><span>{t("previews.analysis.sourceFreshnessIncluded")}</span></div>
        </PreviewPanel>
        <PreviewPanel className="overflow-hidden">
          <div className="border-b p-4"><SectionLabel>{t("previews.analysis.researchQueue")}</SectionLabel><h2 className="mt-1.5 text-base font-semibold">{t("previews.analysis.topicsToReview")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("previews.analysis.sourceLinkedOnly")}</p></div>
          <div className="flex min-h-56 flex-col items-center justify-center px-6 py-8 text-center"><div className="flex size-10 items-center justify-center rounded-xl bg-muted/60 text-muted-foreground"><FileSearch size={17} aria-hidden="true" /></div><h3 className="mt-3 text-sm font-semibold">{t("previews.analysis.noAnalyses")}</h3><p className="mt-1 max-w-xs text-sm leading-6 text-muted-foreground">{t("previews.analysis.noSourcesOrRuns")}</p><Button className="mt-4" variant="outline" disabled>{t("previews.analysis.startAnalysis")} <ArrowUpRight aria-hidden="true" /></Button></div>
          <div className="border-t p-4 text-xs leading-5 text-muted-foreground">{t("previews.analysis.disconnectedDependencies")}</div>
        </PreviewPanel>
      </div>
      <div className="rounded-xl border border-border bg-muted/50 p-4 text-sm leading-6 text-muted-foreground"><Badge variant="outline" className="mb-2">{t("previews.analysis.blockedDependenciesBadge")}</Badge><p>{t("previews.analysis.blockedDependencies")}</p></div>
    </PreviewPage>
  );
}
