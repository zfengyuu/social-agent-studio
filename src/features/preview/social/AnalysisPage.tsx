import { useState } from "react";
import { ArrowUpRight, BarChart3, CalendarRange, FileSearch, MessageSquareText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewPage, PreviewPanel, SectionLabel } from "./PreviewChrome";

const ranges = ["7 days", "30 days", "90 days"] as const;
type Range = (typeof ranges)[number];

export default function AnalysisPreviewPage() {
  const [range, setRange] = useState<Range>("30 days");
  return (
    <PreviewPage
      eyebrow="Social · F04-03"
      title="Analysis & insights"
      description="Understand audience questions and post themes with every suggestion tied back to its source."
      featureIds={["F04-03"]}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3.5">
        <div className="flex items-center gap-3"><div className="flex size-9 items-center justify-center rounded-lg bg-muted text-muted-foreground"><CalendarRange size={17} aria-hidden="true" /></div><div><p className="text-sm font-medium">Reporting period</p><p className="text-xs text-muted-foreground">Date range selection is local to this preview</p></div></div>
        <div className="flex gap-1 rounded-lg border p-1" aria-label="Analysis date range">
          {ranges.map((item) => <Button key={item} type="button" size="sm" variant={range === item ? "secondary" : "ghost"} aria-pressed={range === item} onClick={() => setRange(item)}>{item}</Button>)}
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {[
          [BarChart3, "Post performance", "No data"],
          [MessageSquareText, "Customer questions", "No data"],
          [FileSearch, "Source-backed insights", "No data"],
        ].map(([Icon, title, value]) => {
          const IconComponent = Icon as typeof BarChart3;
          return <PreviewPanel key={title as string} className="p-3.5"><div className="flex items-center justify-between"><SectionLabel>{title as string}</SectionLabel><IconComponent className="size-4 text-muted-foreground" aria-hidden="true" /></div><p className="mt-2.5 text-lg font-semibold tracking-tight">{value as string}</p><p className="mt-1 text-xs text-muted-foreground">Waiting for authorized source data</p></PreviewPanel>;
        })}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(18rem,0.75fr)]">
        <PreviewPanel className="overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4"><div><SectionLabel>Performance overview</SectionLabel><h2 className="mt-1.5 text-base font-semibold">Post trends</h2><p className="mt-1 text-sm text-muted-foreground">{range} · no connected data</p></div><Badge variant="outline">No metrics loaded</Badge></div>
          <div className="relative flex min-h-60 items-center justify-center overflow-hidden bg-muted/[0.08] p-6">
            <div className="pointer-events-none absolute inset-6 flex flex-col justify-between" aria-hidden="true">{[0, 1, 2, 3].map((line) => <span key={line} className="border-t border-dashed" />)}</div>
            <div className="relative max-w-sm text-center"><div className="mx-auto flex size-11 items-center justify-center rounded-2xl border bg-card text-muted-foreground"><BarChart3 size={19} aria-hidden="true" /></div><h3 className="mt-4 text-sm font-semibold">Insights will appear when source data is available</h3><p className="mt-1 text-sm leading-6 text-muted-foreground">This chart contains no sample or generated metrics. Connect an authorized source to see verified results.</p></div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs text-muted-foreground"><span>Metrics are never estimated in this view.</span><span>Source and freshness details will accompany every result.</span></div>
        </PreviewPanel>
        <PreviewPanel className="overflow-hidden">
          <div className="border-b p-4"><SectionLabel>Research queue</SectionLabel><h2 className="mt-1.5 text-base font-semibold">Topics to review</h2><p className="mt-1 text-sm text-muted-foreground">Source-linked findings only</p></div>
          <div className="flex min-h-56 flex-col items-center justify-center px-6 py-8 text-center"><div className="flex size-10 items-center justify-center rounded-xl bg-muted/60 text-muted-foreground"><FileSearch size={17} aria-hidden="true" /></div><h3 className="mt-3 text-sm font-semibold">No analyses to review</h3><p className="mt-1 max-w-xs text-sm leading-6 text-muted-foreground">No post sources or analysis runs are available in this workspace.</p><Button className="mt-4" variant="outline" disabled>Start analysis <ArrowUpRight aria-hidden="true" /></Button></div>
          <div className="border-t p-4 text-xs leading-5 text-muted-foreground">Post reading, AI analysis, citations, uncertainty, and approved product facts are not connected.</div>
        </PreviewPanel>
      </div>
      <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-4 text-sm leading-6 text-muted-foreground"><Badge variant="outline" className="mb-2">F04-03 · blocked dependencies</Badge><p>Analysis requires authorized post reads, product knowledge, and the configured AI provider. No external content or AI request is loaded by this screen.</p></div>
    </PreviewPage>
  );
}
