import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Archive, ArrowDownUp, BookOpenCheck, CircleHelp, FileQuestion, Package2, Plus, Search, ShieldCheck, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewIntro, PreviewPage, SectionTitle } from "./PreviewPrimitives";
import { PreviewNotice } from "@/features/preview/PreviewNotice";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatNumber } from "@/lib/locale-format";

type CatalogTab = "Products" | "FAQs" | "Questions";
const TAB_KEYS: Record<CatalogTab, string> = {
  Products: "products.tabs.products",
  FAQs: "products.tabs.faqs",
  Questions: "products.tabs.questions",
};

const demoProduct = {
  id: "demo-product",
};

export default function ProductsPreviewPage() {
  const { t, i18n } = useTranslation("intelligence");
  const locale = uiLocaleFromLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [tab, setTab] = useState<CatalogTab>("Products");
  const [search, setSearch] = useState("");
  const [selectedProductId, setSelectedProductId] = useState(demoProduct.id);
  const [productNameInput, setProductNameInput] = useState("");
  const productLabel = t("products.exampleProduct");
  const fixtureLabel = t("products.previewFixture");

  const showDemoProduct = useMemo(() => {
    const query = search.trim().toLowerCase();
    return !query || `${productLabel} ${fixtureLabel}`.toLowerCase().includes(query);
  }, [fixtureLabel, productLabel, search]);

  return (
    <PreviewPage>
      <PreviewIntro
        eyebrow={t("products.eyebrow")}
        title={t("products.title")}
        description={t("products.description")}
        featureIds={["F03-03", "F03-02"]}
        action={<Button disabled><Plus /> {t("products.addProduct")}</Button>}
      />
      <PreviewNotice featureIds={["F03-03"]} />

      <div className="grid gap-3 sm:grid-cols-3">
        <SummaryTile icon={<Package2 />} label={t("products.catalog")} value={t("products.notConnected")} />
        <SummaryTile icon={<BookOpenCheck />} label={t("products.approvedFacts")} value={t("products.unavailable")} />
        <SummaryTile icon={<FileQuestion />} label={t("products.openQuestions")} value={t("products.unavailable")} />
      </div>

      <section className="overflow-hidden rounded-xl border bg-card" aria-label={t("products.browser")}>
        <div className="flex flex-col gap-3 border-b p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label={t("products.sections")}>
            {(["Products", "FAQs", "Questions"] as const).map((nextTab) => (
              <button key={nextTab} type="button" role="tab" aria-selected={tab === nextTab} onClick={() => setTab(nextTab)} className={`h-8 rounded-lg px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${tab === nextTab ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>
                {t(TAB_KEYS[nextTab])}
              </button>
            ))}
          </div>
          <label className="relative block w-full sm:max-w-xs">
            <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input type="search" aria-label={t("products.search", { section: t(TAB_KEYS[tab]).toLowerCase() })} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("products.searchPlaceholder", { section: t(TAB_KEYS[tab]).toLowerCase() })} className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50" />
          </label>
        </div>

        {tab === "Products" ? (
          <div className="grid min-h-[24rem] lg:grid-cols-[minmax(15rem,0.72fr)_minmax(0,1.28fr)]">
            <div className="border-b p-4 lg:border-b-0 lg:border-r">
              <SectionTitle title={t(TAB_KEYS.Products)} description={t("products.localPreviewFilter")} trailing={<Badge variant="outline">{t("products.exampleFixture")}</Badge>} />
              <div className="mt-4 space-y-2">
                {showDemoProduct ? (
                  <button type="button" onClick={() => setSelectedProductId(demoProduct.id)} aria-pressed={selectedProductId === demoProduct.id} className={`w-full rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedProductId === demoProduct.id ? "border-primary/50 bg-primary/5" : "hover:bg-muted/30"}`}>
                    <span className="flex items-start justify-between gap-3"><span><span className="block font-medium">{productLabel}</span><span className="mt-1 block text-xs text-muted-foreground">{fixtureLabel}</span></span><Badge variant="secondary">{t("products.exampleOnly")}</Badge></span>
                    <span className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"><Archive aria-hidden="true" className="size-3.5" />{t("products.notSavedNotApproved")}</span>
                  </button>
                ) : (
                  <div className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{t("products.noSearchMatches")}</div>
                )}
              </div>
              <div className="mt-4 rounded-xl bg-muted/30 p-3 text-xs leading-5 text-muted-foreground">{t("products.fixturePrivacy")}</div>
            </div>

            <div className="p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><p className="text-xs font-medium uppercase tracking-[0.15em] text-muted-foreground">{t("products.productRecord")}</p><h2 className="mt-1 text-xl font-semibold">{selectedProductId ? productLabel : t("products.selectProduct")}</h2></div>
                <Badge variant="outline">{t("products.notApproved")}</Badge>
              </div>
              <div className="mt-5 rounded-lg border border-border bg-muted/30 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold"><Sparkles aria-hidden="true" className="size-4 text-muted-foreground" /> {t("products.exampleContentOnly")}</p>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">{t("products.fixtureNoRealClaims")}</p>
              </div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                {(["exampleFact", "priceUnavailable", "imagesUnavailable"] as const).map((key, index) => <FactTile key={key} index={formatNumber(index + 1, locale)} text={t(`products.facts.${key}`)} />)}
              </div>
              <div className="mt-5 grid gap-4 md:grid-cols-[1fr_0.75fr]">
                <label className="space-y-2 text-sm font-medium">{t("products.localNameField")}
                  <input value={productNameInput} onChange={(event) => setProductNameInput(event.target.value)} placeholder={t("products.localNamePlaceholder")} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm font-normal outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50" />
                  <span className="block text-xs font-normal text-muted-foreground">{t("products.temporaryInputNotice")}</span>
                </label>
                <div className="rounded-xl border p-3"><p className="flex items-center gap-2 text-sm font-medium"><ShieldCheck aria-hidden="true" className="size-4 text-muted-foreground" />{t("products.approvalWorkflow")}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{t("products.reviewNotConnected")}</p></div>
              </div>
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <p className="flex items-center gap-2 text-xs text-muted-foreground"><ArrowDownUp aria-hidden="true" className="size-3.5" />{t("products.unsavedPreview")}</p>
                <Button disabled aria-label={t("products.saveProduct")}>{t("products.saveProduct")}</Button>
              </div>
            </div>
          </div>
        ) : tab === "FAQs" ? (
          <EmptyCatalog icon={<CircleHelp />} title={t("products.faqUnavailableTitle")} detail={t("products.faqUnavailableDescription")} />
        ) : (
          <EmptyCatalog icon={<FileQuestion />} title={t("products.questionsUnavailableTitle")} detail={t("products.questionsUnavailableDescription")} />
        )}
      </section>
    </PreviewPage>
  );
}

function SummaryTile({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return <article className="rounded-lg border border-border bg-card p-4"><span className="flex size-9 items-center justify-center rounded-md bg-muted text-muted-foreground">{icon}</span><p className="mt-3 text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold">{value}</p></article>;
}

function FactTile({ index, text }: { index: string; text: string }) {
  return <div className="flex gap-3 rounded-xl border bg-background p-3"><span className="grid size-7 shrink-0 place-items-center rounded-lg bg-muted text-xs font-semibold text-muted-foreground">{index}</span><p className="text-sm leading-5 text-muted-foreground">{text}</p></div>;
}

function EmptyCatalog({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return <div className="flex min-h-48 flex-col items-center justify-center px-6 py-8 text-center"><span className="grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground">{icon}</span><h2 className="mt-3 text-base font-semibold">{title}</h2><p className="mt-1 max-w-md text-sm leading-5 text-muted-foreground">{detail}</p></div>;
}
