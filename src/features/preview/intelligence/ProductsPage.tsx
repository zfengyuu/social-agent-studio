import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Archive, ArrowDownUp, BookOpenCheck, CircleHelp, FileQuestion, Package2, Plus, Search, ShieldCheck, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewIntro, PreviewPage, SectionTitle } from "./PreviewPrimitives";
import { PreviewNotice } from "@/features/preview/PreviewNotice";

type CatalogTab = "Products" | "FAQs" | "Questions";

const demoProduct = {
  id: "demo-product",
  name: "Example product",
  category: "Preview fixture",
  facts: ["Example value — replace with a verified product fact", "No approved price configured", "Images are not connected"],
};

export default function ProductsPreviewPage() {
  const [tab, setTab] = useState<CatalogTab>("Products");
  const [search, setSearch] = useState("");
  const [selectedProductId, setSelectedProductId] = useState(demoProduct.id);
  const [productName, setProductName] = useState("");

  const showDemoProduct = useMemo(() => {
    const query = search.trim().toLowerCase();
    return !query || `${demoProduct.name} ${demoProduct.category}`.toLowerCase().includes(query);
  }, [search]);

  return (
    <PreviewPage>
      <PreviewIntro
        eyebrow="Intelligence / Products"
        title="Product knowledge"
        description="Organize verified product facts, approved FAQs, and questions that need a human answer before an agent can use them."
        featureIds={["F03-03", "F03-02"]}
        action={<Button disabled><Plus /> Add product</Button>}
      />
      <PreviewNotice featureIds={["F03-03"]} />

      <div className="grid gap-3 sm:grid-cols-3">
        <SummaryTile icon={<Package2 />} label="Product catalog" value="Not connected" tone="text-sky-700 bg-sky-500/10" />
        <SummaryTile icon={<BookOpenCheck />} label="Approved facts" value="Unavailable" tone="text-emerald-700 bg-emerald-500/10" />
        <SummaryTile icon={<FileQuestion />} label="Open questions" value="Unavailable" tone="text-amber-700 bg-amber-500/10" />
      </div>

      <section className="overflow-hidden rounded-2xl border bg-card" aria-label="Product knowledge browser">
        <div className="flex flex-col gap-4 border-b p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Product knowledge sections">
            {(["Products", "FAQs", "Questions"] as const).map((nextTab) => (
              <button key={nextTab} type="button" role="tab" aria-selected={tab === nextTab} onClick={() => setTab(nextTab)} className={`h-8 rounded-lg px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${tab === nextTab ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
                {nextTab}
              </button>
            ))}
          </div>
          <label className="relative block w-full sm:max-w-xs">
            <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input type="search" aria-label={`Search ${tab.toLowerCase()}`} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${tab.toLowerCase()}…`} className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50" />
          </label>
        </div>

        {tab === "Products" ? (
          <div className="grid min-h-[27rem] lg:grid-cols-[minmax(15rem,0.72fr)_minmax(0,1.28fr)]">
            <div className="border-b p-4 lg:border-b-0 lg:border-r sm:p-5">
              <SectionTitle title="Products" description="Local preview filter" trailing={<Badge variant="outline">Example fixture</Badge>} />
              <div className="mt-4 space-y-2">
                {showDemoProduct ? (
                  <button type="button" onClick={() => setSelectedProductId(demoProduct.id)} aria-pressed={selectedProductId === demoProduct.id} className={`w-full rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedProductId === demoProduct.id ? "border-primary/50 bg-primary/5" : "hover:bg-muted/30"}`}>
                    <span className="flex items-start justify-between gap-3"><span><span className="block font-medium">{demoProduct.name}</span><span className="mt-1 block text-xs text-muted-foreground">{demoProduct.category}</span></span><Badge variant="secondary">Example only</Badge></span>
                    <span className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"><Archive aria-hidden="true" className="size-3.5" />Not saved · not approved</span>
                  </button>
                ) : (
                  <div className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">No preview examples match this search.</div>
                )}
              </div>
              <div className="mt-4 rounded-xl bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">Example fixture content is not stored and will never be used to answer a customer.</div>
            </div>

            <div className="p-4 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><p className="text-xs font-medium uppercase tracking-[0.15em] text-muted-foreground">Product record</p><h2 className="mt-1 text-xl font-semibold">{selectedProductId ? demoProduct.name : "Select a product"}</h2></div>
                <Badge variant="outline">Not approved</Badge>
              </div>
              <div className="mt-5 rounded-xl border border-amber-300/60 bg-amber-50/50 p-4 dark:border-amber-900 dark:bg-amber-950/20">
                <p className="flex items-center gap-2 text-sm font-semibold"><Sparkles aria-hidden="true" className="size-4" /> Example content only</p>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">Replace this fixture with verified product details. No actual name, price, or product claim is present.</p>
              </div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {demoProduct.facts.map((fact, index) => <FactTile key={fact} index={index + 1} text={fact} />)}
              </div>
              <div className="mt-5 grid gap-4 md:grid-cols-[1fr_0.75fr]">
                <label className="space-y-2 text-sm font-medium">Local name field
                  <input value={productName} onChange={(event) => setProductName(event.target.value)} placeholder="Type to preview the form" className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm font-normal outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50" />
                  <span className="block text-xs font-normal text-muted-foreground">This input is temporary and is not saved.</span>
                </label>
                <div className="rounded-xl border p-3"><p className="flex items-center gap-2 text-sm font-medium"><ShieldCheck aria-hidden="true" className="size-4 text-muted-foreground" />Approval workflow</p><p className="mt-1 text-xs leading-5 text-muted-foreground">Version history and fact review are not connected.</p></div>
              </div>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <p className="flex items-center gap-2 text-xs text-muted-foreground"><ArrowDownUp aria-hidden="true" className="size-3.5" />Unsaved local preview</p>
                <Button disabled aria-label="Save product">Save product</Button>
              </div>
            </div>
          </div>
        ) : tab === "FAQs" ? (
          <EmptyCatalog icon={<CircleHelp />} title="FAQ records are not connected" detail="Approved answers and their product fact sources will appear here when the knowledge store is implemented." />
        ) : (
          <EmptyCatalog icon={<FileQuestion />} title="No question data is loaded" detail="Unanswered customer questions require an authorized inbox and the consent and retention rules from F04-11." />
        )}
      </section>
    </PreviewPage>
  );
}

function SummaryTile({ icon, label, value, tone }: { icon: ReactNode; label: string; value: string; tone: string }) {
  return <article className="rounded-xl border bg-card p-4"><span className={`flex size-9 items-center justify-center rounded-lg ${tone}`}>{icon}</span><p className="mt-3 text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold">{value}</p></article>;
}

function FactTile({ index, text }: { index: number; text: string }) {
  return <div className="flex gap-3 rounded-xl border bg-background p-3"><span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted text-xs font-semibold text-muted-foreground">0{index}</span><p className="text-sm leading-5 text-muted-foreground">{text}</p></div>;
}

function EmptyCatalog({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return <div className="flex min-h-[24rem] flex-col items-center justify-center px-6 py-12 text-center"><span className="grid size-12 place-items-center rounded-2xl bg-muted text-muted-foreground">{icon}</span><h2 className="mt-4 text-base font-semibold">{title}</h2><p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">{detail}</p></div>;
}
