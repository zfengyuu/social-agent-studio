import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowUpRight,
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  CircleAlert,
  CircleDollarSign,
  Eye,
  ImagePlus,
  Layers3,
  Megaphone,
  MonitorSmartphone,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatCurrency, formatNumber } from "@/lib/locale-format";
import { PreviewNotice } from "@/features/preview/PreviewNotice";

const objectives = [
  ["Awareness", "ads.objectives.awareness"],
  ["Traffic", "ads.objectives.traffic"],
  ["Engagement", "ads.objectives.engagement"],
  ["Leads", "ads.objectives.leads"],
  ["Sales", "ads.objectives.sales"],
] as const;
const currencies = ["USD", "VND", "EUR"];

function FieldLabel({ children, htmlFor }: { children: ReactNode; htmlFor: string }) {
  return (
    <label htmlFor={htmlFor} className="text-sm font-medium text-foreground">
      {children}
    </label>
  );
}

function SectionHeading({
  number,
  icon: Icon,
  title,
  description,
}: {
  number: string;
  icon: typeof Megaphone;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-sm font-semibold text-muted-foreground">
        {number}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
          <h2 className="font-semibold tracking-tight">{title}</h2>
        </div>
        <p className="mt-1 text-sm leading-5 text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

export default function AdsPreviewPage() {
  const { t, i18n } = useTranslation("growth");
  const locale = uiLocaleFromLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [campaignName, setCampaignName] = useState("");
  const [objective, setObjective] = useState("");
  const [accountName, setAccountName] = useState("");
  const [audience, setAudience] = useState("");
  const [currency, setCurrency] = useState("VND");
  const [dailyBudget, setDailyBudget] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [primaryText, setPrimaryText] = useState("");
  const [headline, setHeadline] = useState("");
  const [destination, setDestination] = useState("");

  const missingFields = [
    !campaignName.trim() && t("ads.fields.campaignName"),
    !objective && t("ads.fields.objective"),
    !accountName.trim() && t("ads.fields.adAccount"),
    !audience.trim() && t("ads.fields.audience"),
    !dailyBudget && t("ads.fields.dailyBudget"),
    !startDate && t("ads.fields.startDate"),
    !primaryText.trim() && t("ads.fields.primaryText"),
    !headline.trim() && t("ads.fields.headline"),
  ].filter(Boolean) as string[];

  const formattedBudget = dailyBudget
    ? formatCurrency(Number(dailyBudget), locale, currency)
    : null;

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6">
      <header className="flex flex-col justify-between gap-4 border-b border-border pb-4 xl:flex-row xl:items-end">
        <div className="space-y-1.5">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{t("ads.eyebrow")}</p>
            <h1 className="mt-1.5 text-2xl font-semibold tracking-tight">{t("ads.title")}</h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-5 text-muted-foreground">
              {t("ads.description")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled title={t("ads.disabled.saveDraft")}>
            {t("ads.saveDraft")}
          </Button>
          <Button disabled title={t("ads.disabled.activateCampaign")}>
            <Megaphone aria-hidden="true" />
            {t("ads.activateCampaign")}
          </Button>
        </div>
      </header>

      <PreviewNotice
        label={t("ads.title")}
        featureIds={["F05-09", "F05-10", "F05-11"]}
        detail={t("ads.previewDisclosure")}
      />

      <section className="overflow-hidden rounded-xl border border-border bg-card" aria-labelledby="ads-reporting-heading">
        <div className="flex flex-col justify-between gap-4 border-b border-border p-4 sm:flex-row sm:items-start sm:p-5">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <BarChart3 className="size-4" aria-hidden="true" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="ads-reporting-heading" className="text-lg font-semibold tracking-tight">{t("ads.reporting.title")}</h2>
                <Badge variant="outline">{t("ads.notConnected")}</Badge>
              </div>
              <p className="mt-1 max-w-3xl text-sm leading-5 text-muted-foreground">
                {t("ads.reporting.description")}
              </p>
            </div>
          </div>
          <Button variant="outline" disabled title={t("ads.disabled.connectAccount")}>
            {t("ads.reporting.connectAccount")}
          </Button>
        </div>
        <div className="grid divide-y divide-border lg:grid-cols-[0.8fr_1.2fr] lg:divide-x lg:divide-y-0">
          <section className="p-4 sm:p-5" aria-labelledby="reporting-state-heading">
            <div className="flex items-center gap-2">
              <BarChart3 className="size-4 text-muted-foreground" aria-hidden="true" />
              <h3 id="reporting-state-heading" className="text-sm font-semibold">{t("ads.reporting.section")}</h3>
            </div>
            <div className="mt-4 rounded-lg border border-dashed border-border bg-muted p-4">
              <p className="text-sm font-medium">{t("ads.reporting.noMetrics")}</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {t("ads.reporting.noMetricsDescription")}
              </p>
              <Badge className="mt-3" variant="secondary">{t("ads.reporting.unavailableBadge")}</Badge>
            </div>
          </section>

          <section className="p-4 sm:p-5" aria-labelledby="paused-resources-heading">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2">
                <Layers3 className="size-4 text-muted-foreground" aria-hidden="true" />
                <h3 id="paused-resources-heading" className="text-sm font-semibold">{t("ads.pausedResources.title")}</h3>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled title={t("ads.disabled.refreshResources")}>
                  {t("ads.pausedResources.refresh")}
                </Button>
                <Button size="sm" disabled title={t("ads.disabled.createPausedResource")}>
                  {t("ads.pausedResources.create")}
                </Button>
              </div>
            </div>
            <div className="mt-4 flex min-h-28 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-muted px-5 py-5 text-center">
              <span className="flex size-9 items-center justify-center rounded-lg bg-background text-muted-foreground">
                <Layers3 className="size-4" aria-hidden="true" />
              </span>
              <p className="mt-2 text-sm font-medium">{t("ads.pausedResources.unavailableTitle")}</p>
              <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
                {t("ads.pausedResources.unavailableDescription")}
              </p>
            </div>
          </section>
        </div>
      </section>

      <section className="grid gap-4 2xl:grid-cols-[minmax(0,1.1fr)_minmax(390px,0.9fr)]">
        <div className="space-y-4">
          <section className="rounded-xl border border-border bg-card p-4 sm:p-5" aria-labelledby="campaign-setup-heading">
            <SectionHeading
              number="01"
              icon={Megaphone}
              title={t("ads.campaignSetup.title")}
              description={t("ads.campaignSetup.description")}
            />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <FieldLabel htmlFor="campaign-name">{t("ads.fields.campaignName")}</FieldLabel>
                <Input
                  id="campaign-name"
                  placeholder={t("ads.placeholders.campaignName")}
                  value={campaignName}
                  onChange={(event) => setCampaignName(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="campaign-objective">{t("ads.fields.objective")}</FieldLabel>
                <div className="relative">
                  <select
                    id="campaign-objective"
                    className="h-9 w-full appearance-none rounded-lg border border-input bg-background px-3 pr-9 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                    value={objective}
                    onChange={(event) => setObjective(event.target.value)}
                  >
                    <option value="">{t("ads.placeholders.objective")}</option>
                    {objectives.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                </div>
                <p className="text-xs text-muted-foreground">{t("ads.objectiveDisclosure")}</p>
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="ad-account">{t("ads.fields.adAccount")}</FieldLabel>
                <Input
                  id="ad-account"
                  placeholder={t("ads.placeholders.adAccount")}
                  value={accountName}
                  onChange={(event) => setAccountName(event.target.value)}
                />
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-border bg-card p-4 sm:p-5" aria-labelledby="audience-budget-heading">
            <SectionHeading
              number="02"
              icon={CircleDollarSign}
              title={t("ads.audienceBudget.title")}
              description={t("ads.audienceBudget.description")}
            />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <FieldLabel htmlFor="campaign-audience">{t("ads.fields.audience")}</FieldLabel>
                <Input
                  id="campaign-audience"
                  placeholder={t("ads.placeholders.audience")}
                  value={audience}
                  onChange={(event) => setAudience(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="daily-budget">{t("ads.fields.dailyBudget")}</FieldLabel>
                <Input
                  id="daily-budget"
                  type="number"
                  min="0"
                  inputMode="decimal"
                  placeholder="0"
                  value={dailyBudget}
                  onChange={(event) => setDailyBudget(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="budget-currency">{t("ads.fields.currency")}</FieldLabel>
                <div className="relative">
                  <select
                    id="budget-currency"
                    className="h-9 w-full appearance-none rounded-lg border border-input bg-background px-3 pr-9 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                    value={currency}
                    onChange={(event) => setCurrency(event.target.value)}
                  >
                    {currencies.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                </div>
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="campaign-start">{t("ads.fields.startDate")}</FieldLabel>
                <Input id="campaign-start" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="campaign-end">{t("ads.fields.endDate")} <span className="font-normal text-muted-foreground">{t("ads.optional")}</span></FieldLabel>
                <Input id="campaign-end" type="date" min={startDate || undefined} value={endDate} onChange={(event) => setEndDate(event.target.value)} />
              </div>
            </div>
            <div className="mt-5 flex items-start gap-3 rounded-lg border border-border bg-muted p-3.5">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <p className="text-xs leading-5 text-muted-foreground">
                {t("ads.budgetDisclosure")}
              </p>
            </div>
          </section>

          <section className="rounded-xl border border-border bg-card p-4 sm:p-5" aria-labelledby="creative-heading">
            <SectionHeading
              number="03"
              icon={ImagePlus}
              title={t("ads.creative.title")}
              description={t("ads.creative.description")}
            />
            <div className="mt-4 space-y-4">
              <div className="space-y-2">
                <FieldLabel htmlFor="primary-text">{t("ads.fields.primaryText")}</FieldLabel>
                <textarea
                  id="primary-text"
                  className="min-h-24 w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none transition placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  placeholder={t("ads.placeholders.primaryText")}
                  value={primaryText}
                  onChange={(event) => setPrimaryText(event.target.value)}
                />
                <p className="text-right text-xs text-muted-foreground">{t("ads.characterCount", { count: primaryText.length, formattedCount: formatNumber(primaryText.length, locale) })}</p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <FieldLabel htmlFor="creative-headline">{t("ads.fields.headline")}</FieldLabel>
                  <Input id="creative-headline" placeholder={t("ads.placeholders.headline")} value={headline} onChange={(event) => setHeadline(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <FieldLabel htmlFor="creative-destination">{t("ads.fields.destinationUrl")}</FieldLabel>
                  <Input id="creative-destination" type="url" placeholder="https://example.com" value={destination} onChange={(event) => setDestination(event.target.value)} />
                </div>
              </div>
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border bg-muted px-6 py-8 text-center">
                <span className="flex size-10 items-center justify-center rounded-lg bg-background text-muted-foreground">
                  <ImagePlus className="size-5" aria-hidden="true" />
                </span>
                <p className="mt-3 text-sm font-medium">{t("ads.creative.assetSlot")}</p>
                <p className="mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
                  {t("ads.creative.assetDisclosure")}
                </p>
                <Button className="mt-4" variant="outline" size="sm" disabled title={t("ads.disabled.addImage")}>
                  {t("ads.creative.addImage")}
                </Button>
              </div>
            </div>
          </section>
        </div>

        <aside className="space-y-4 2xl:sticky 2xl:top-4 2xl:self-start" aria-label={t("ads.review.ariaLabel")}>
          <section className="overflow-hidden rounded-xl border border-border bg-card" aria-labelledby="preview-heading">
            <div className="flex items-start justify-between gap-4 border-b border-border p-4">
              <div>
                <div className="flex items-center gap-2">
                  <Eye className="size-4 text-muted-foreground" aria-hidden="true" />
                  <h2 id="preview-heading" className="font-semibold tracking-tight">{t("ads.review.creativePreview")}</h2>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{t("ads.review.previewUpdates")}</p>
              </div>
              <Badge variant="outline" className="shrink-0">{t("ads.localPreview")}</Badge>
            </div>
            <div className="bg-muted p-3 sm:p-4">
              <div className="mx-auto max-w-[440px] overflow-hidden rounded-lg border border-border bg-background">
                <div className="flex items-center gap-3 p-4">
                  <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <Megaphone className="size-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{accountName.trim() || t("ads.preview.adAccountFallback")}</p>
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">{t("ads.preview.sponsored")} <span aria-hidden="true">·</span> {t("ads.localPreview")}</p>
                  </div>
                  <MonitorSmartphone className="size-4 text-muted-foreground" aria-label={t("ads.preview.mobileFeedFormat")} />
                </div>
                <div className="px-4 pb-3">
                  <p className="min-h-10 whitespace-pre-wrap break-words text-sm leading-5">
                    {primaryText.trim() || <span className="text-muted-foreground">{t("ads.preview.primaryTextPlaceholder")}</span>}
                  </p>
                </div>
                <div className="flex aspect-[1.25/1] flex-col items-center justify-center border-y border-border bg-muted px-8 text-center">
                  <div className="flex size-12 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground">
                    <ImagePlus className="size-5" aria-hidden="true" />
                  </div>
                  <p className="mt-3 text-sm font-medium">{t("ads.preview.imageArea")}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{t("ads.preview.noAsset")}</p>
                </div>
                <div className="flex items-center gap-3 bg-muted p-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs uppercase tracking-wide text-muted-foreground">{destination.trim() || t("ads.preview.destinationFallback")}</p>
                    <p className="mt-1 truncate text-sm font-semibold">{headline.trim() || t("ads.preview.headlineFallback")}</p>
                  </div>
                  <Button variant="secondary" size="sm" disabled aria-label={t("ads.preview.callToAction")}>
                    {t("ads.preview.learnMore")}
                    <ArrowUpRight aria-hidden="true" />
                  </Button>
                </div>
              </div>
              <p className="mx-auto mt-3 max-w-[440px] text-center text-xs leading-5 text-muted-foreground">
                {t("ads.preview.illustrativeDisclosure")}
              </p>
            </div>
          </section>

          <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="review-heading">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
              <h2 id="review-heading" className="font-semibold tracking-tight">{t("ads.review.beforeLaunch")}</h2>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{t("ads.review.activationUnavailable")}</p>
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2.5 text-sm">
                <span className="flex items-center gap-2 text-muted-foreground"><CircleDollarSign className="size-4" aria-hidden="true" />{t("ads.fields.dailyBudget")}</span>
                <span className="font-medium">{formattedBudget ?? t("ads.notSet")}</span>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg bg-muted px-3 py-2.5 text-sm">
                <span className="flex items-center gap-2 text-muted-foreground"><CalendarDays className="size-4" aria-hidden="true" />{t("ads.fields.schedule")}</span>
                <span className="font-medium">{startDate || t("ads.notSet")}{endDate ? ` – ${endDate}` : ""}</span>
              </div>
            </div>
            <div className="mt-4 rounded-lg border border-border p-3.5">
              <p className="flex items-center gap-2 text-sm font-medium">
                <span className="flex size-5 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  {missingFields.length === 0 ? <Check className="size-3" aria-hidden="true" /> : <span className="text-xs">{formatNumber(missingFields.length, locale)}</span>}
                </span>
                {missingFields.length === 0 ? t("ads.review.planningFieldsFilled") : t("ads.review.planningFieldsToComplete")}
              </p>
              {missingFields.length > 0 ? (
                <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 pl-7 text-xs text-muted-foreground">
                  {missingFields.map((field) => <li key={field}>{field}</li>)}
                </ul>
              ) : (
                <p className="mt-2 pl-7 text-xs leading-5 text-muted-foreground">
                  {t("ads.review.planningFieldsDisclosure")}
                </p>
              )}
            </div>
            <Button className="mt-4 w-full" disabled title={t("ads.disabled.activationGuard")}>
              <Megaphone aria-hidden="true" />
              {t("ads.activateCampaign")}
            </Button>
            <div className="mt-3 flex items-start gap-2 text-xs leading-5 text-muted-foreground">
              <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              {t("ads.review.featureStatus")}
            </div>
          </section>
        </aside>
      </section>

      <footer className="flex flex-col gap-2 rounded-lg border border-border bg-muted px-4 py-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <p>{t("ads.footer.localSession")}</p>
        <p className="flex items-center gap-1.5"><ShieldCheck className="size-3.5" aria-hidden="true" /> {t("ads.footer.noExternalRequest")}</p>
      </footer>
    </main>
  );
}
