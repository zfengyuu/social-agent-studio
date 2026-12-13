import { useMemo, useState } from "react";
import type { ReactNode } from "react";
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
import { PreviewNotice } from "@/features/preview/PreviewNotice";

const objectives = ["Awareness", "Traffic", "Engagement", "Leads", "Sales"];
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
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-sm font-semibold text-primary">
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

  const missingFields = useMemo(() => [
    !campaignName.trim() && "Campaign name",
    !objective && "Objective",
    !accountName.trim() && "Ad account",
    !audience.trim() && "Audience",
    !dailyBudget && "Daily budget",
    !startDate && "Start date",
    !primaryText.trim() && "Primary text",
    !headline.trim() && "Headline",
  ].filter(Boolean) as string[], [
    accountName,
    audience,
    campaignName,
    dailyBudget,
    headline,
    objective,
    primaryText,
    startDate,
  ]);

  const formattedBudget = dailyBudget
    ? new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(dailyBudget))
    : null;

  return (
    <main className="mx-auto w-full max-w-[1500px] space-y-6 p-5 lg:p-8">
      <header className="flex flex-col justify-between gap-5 border-b border-border pb-6 xl:flex-row xl:items-end">
        <div className="space-y-3">
          <div>
            <p className="mb-1 text-sm font-medium text-muted-foreground">Growth / Advertising</p>
            <h1 className="text-3xl font-semibold tracking-tight">Ads studio</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              Shape a campaign and review the creative layout. Changes stay in this screen and are not saved or sent to an ad platform.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled title="Local draft persistence is not implemented">
            Save draft
          </Button>
          <Button disabled title="Campaign activation is unavailable in preview mode">
            <Megaphone aria-hidden="true" />
            Activate campaign
          </Button>
        </div>
      </header>

      <PreviewNotice
        label="Ads studio"
        featureIds={["F05-09", "F05-10", "F05-11"]}
        detail="Campaign values stay in this screen session. Account connection, draft persistence, reporting, and activation are not available."
      />

      <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-labelledby="ads-reporting-heading">
        <div className="flex flex-col justify-between gap-4 border-b border-border p-5 sm:flex-row sm:items-start sm:p-6">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <BarChart3 className="size-4" aria-hidden="true" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="ads-reporting-heading" className="text-lg font-semibold tracking-tight">Meta Ads reporting & paused resources</h2>
                <Badge variant="outline">Not connected</Badge>
              </div>
              <p className="mt-1 max-w-3xl text-sm leading-5 text-muted-foreground">
                Reporting data and paused campaign resources are unavailable until a permitted ad account is connected and verified.
              </p>
            </div>
          </div>
          <Button variant="outline" disabled title="Meta Ads account connection is not implemented">
            Connect ad account
          </Button>
        </div>
        <div className="grid divide-y divide-border lg:grid-cols-[0.8fr_1.2fr] lg:divide-x lg:divide-y-0">
          <section className="p-5 sm:p-6" aria-labelledby="reporting-state-heading">
            <div className="flex items-center gap-2">
              <BarChart3 className="size-4 text-muted-foreground" aria-hidden="true" />
              <h3 id="reporting-state-heading" className="text-sm font-semibold">Reporting</h3>
            </div>
            <div className="mt-4 rounded-xl border border-dashed border-border bg-muted/20 p-4">
              <p className="text-sm font-medium">No metrics loaded</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Spend, delivery, and results are unavailable. No zero values or sample metrics are being shown.
              </p>
              <Badge className="mt-3" variant="secondary">Unavailable · account not connected</Badge>
            </div>
          </section>

          <section className="p-5 sm:p-6" aria-labelledby="paused-resources-heading">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2">
                <Layers3 className="size-4 text-muted-foreground" aria-hidden="true" />
                <h3 id="paused-resources-heading" className="text-sm font-semibold">Paused resources</h3>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled title="There is no connected account to query">
                  Refresh list
                </Button>
                <Button size="sm" disabled title="Creating a paused resource requires an authorized account">
                  Create paused resource
                </Button>
              </div>
            </div>
            <div className="mt-4 flex min-h-28 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 px-5 py-5 text-center">
              <span className="flex size-9 items-center justify-center rounded-lg bg-background text-muted-foreground shadow-sm">
                <Layers3 className="size-4" aria-hidden="true" />
              </span>
              <p className="mt-2 text-sm font-medium">Paused resource list unavailable</p>
              <p className="mt-1 max-w-xl text-xs leading-5 text-muted-foreground">
                The account is disconnected, so resources could not be queried. This is not a confirmed empty list; no resources have been created or changed.
              </p>
            </div>
          </section>
        </div>
      </section>

      <section className="grid gap-6 2xl:grid-cols-[minmax(0,1.1fr)_minmax(390px,0.9fr)]">
        <div className="space-y-5">
          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6" aria-labelledby="campaign-setup-heading">
            <SectionHeading
              number="01"
              icon={Megaphone}
              title="Campaign setup"
              description="Set the planning context. Account and campaign data are not connected."
            />
            <div className="mt-6 grid gap-5 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <FieldLabel htmlFor="campaign-name">Campaign name</FieldLabel>
                <Input
                  id="campaign-name"
                  placeholder="For example, Summer collection launch"
                  value={campaignName}
                  onChange={(event) => setCampaignName(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="campaign-objective">Objective</FieldLabel>
                <div className="relative">
                  <select
                    id="campaign-objective"
                    className="h-9 w-full appearance-none rounded-lg border border-input bg-background px-3 pr-9 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                    value={objective}
                    onChange={(event) => setObjective(event.target.value)}
                  >
                    <option value="">Choose an objective</option>
                    {objectives.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                </div>
                <p className="text-xs text-muted-foreground">Planning labels only; no platform objective is created.</p>
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="ad-account">Ad account</FieldLabel>
                <Input
                  id="ad-account"
                  placeholder="Choose an account after connection"
                  value={accountName}
                  onChange={(event) => setAccountName(event.target.value)}
                />
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6" aria-labelledby="audience-budget-heading">
            <SectionHeading
              number="02"
              icon={CircleDollarSign}
              title="Audience & budget"
              description="Draft the intended audience and spend boundaries for review."
            />
            <div className="mt-6 grid gap-5 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <FieldLabel htmlFor="campaign-audience">Audience</FieldLabel>
                <Input
                  id="campaign-audience"
                  placeholder="Describe who this campaign is for"
                  value={audience}
                  onChange={(event) => setAudience(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="daily-budget">Daily budget</FieldLabel>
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
                <FieldLabel htmlFor="budget-currency">Currency</FieldLabel>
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
                <FieldLabel htmlFor="campaign-start">Start date</FieldLabel>
                <Input id="campaign-start" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="campaign-end">End date <span className="font-normal text-muted-foreground">(optional)</span></FieldLabel>
                <Input id="campaign-end" type="date" min={startDate || undefined} value={endDate} onChange={(event) => setEndDate(event.target.value)} />
              </div>
            </div>
            <div className="mt-5 flex items-start gap-3 rounded-xl border border-border bg-muted/40 p-3.5">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <p className="text-xs leading-5 text-muted-foreground">
                Budget values are a local planning preview only. No payment method, spending limit, or campaign is connected.
              </p>
            </div>
          </section>

          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6" aria-labelledby="creative-heading">
            <SectionHeading
              number="03"
              icon={ImagePlus}
              title="Creative"
              description="Enter copy and a destination to see how a single-image ad could be arranged."
            />
            <div className="mt-6 space-y-5">
              <div className="space-y-2">
                <FieldLabel htmlFor="primary-text">Primary text</FieldLabel>
                <textarea
                  id="primary-text"
                  className="min-h-24 w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none transition placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  placeholder="Write the main message for your ad…"
                  value={primaryText}
                  onChange={(event) => setPrimaryText(event.target.value)}
                />
                <p className="text-right text-xs text-muted-foreground">{primaryText.length} characters · local only</p>
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <FieldLabel htmlFor="creative-headline">Headline</FieldLabel>
                  <Input id="creative-headline" placeholder="A short, clear headline" value={headline} onChange={(event) => setHeadline(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <FieldLabel htmlFor="creative-destination">Destination URL</FieldLabel>
                  <Input id="creative-destination" type="url" placeholder="https://example.com" value={destination} onChange={(event) => setDestination(event.target.value)} />
                </div>
              </div>
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 px-6 py-8 text-center">
                <span className="flex size-10 items-center justify-center rounded-xl bg-background text-muted-foreground shadow-sm">
                  <ImagePlus className="size-5" aria-hidden="true" />
                </span>
                <p className="mt-3 text-sm font-medium">Creative asset slot</p>
                <p className="mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
                  Image upload and media validation are not connected. This preview uses no uploaded or stored media.
                </p>
                <Button className="mt-4" variant="outline" size="sm" disabled title="Media upload is not implemented">
                  Add image
                </Button>
              </div>
            </div>
          </section>
        </div>

        <aside className="space-y-5 2xl:sticky 2xl:top-6 2xl:self-start" aria-label="Campaign review">
          <section className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm" aria-labelledby="preview-heading">
            <div className="flex items-start justify-between gap-4 border-b border-border p-5">
              <div>
                <div className="flex items-center gap-2">
                  <Eye className="size-4 text-muted-foreground" aria-hidden="true" />
                  <h2 id="preview-heading" className="font-semibold tracking-tight">Creative preview</h2>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">Updates as you type. Nothing is published.</p>
              </div>
              <Badge variant="outline" className="shrink-0">Local preview</Badge>
            </div>
            <div className="bg-muted/35 p-4 sm:p-6">
              <div className="mx-auto max-w-[440px] overflow-hidden rounded-xl border border-border bg-background shadow-sm">
                <div className="flex items-center gap-3 p-4">
                  <div className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Megaphone className="size-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{accountName.trim() || "Your ad account"}</p>
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">Sponsored <span aria-hidden="true">·</span> Preview</p>
                  </div>
                  <MonitorSmartphone className="size-4 text-muted-foreground" aria-label="Mobile feed format" />
                </div>
                <div className="px-4 pb-3">
                  <p className="min-h-10 whitespace-pre-wrap break-words text-sm leading-5">
                    {primaryText.trim() || <span className="text-muted-foreground">Your primary text will appear here.</span>}
                  </p>
                </div>
                <div className="flex aspect-[1.25/1] flex-col items-center justify-center border-y border-border bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-primary/10 via-muted/40 to-muted/60 px-8 text-center">
                  <div className="flex size-12 items-center justify-center rounded-2xl border border-border/80 bg-background/80 text-muted-foreground shadow-sm">
                    <ImagePlus className="size-5" aria-hidden="true" />
                  </div>
                  <p className="mt-3 text-sm font-medium">Image preview area</p>
                  <p className="mt-1 text-xs text-muted-foreground">No asset selected</p>
                </div>
                <div className="flex items-center gap-3 bg-muted/35 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs uppercase tracking-wide text-muted-foreground">{destination.trim() || "your-website.com"}</p>
                    <p className="mt-1 truncate text-sm font-semibold">{headline.trim() || "Your headline"}</p>
                  </div>
                  <Button variant="secondary" size="sm" disabled aria-label="Preview call to action">
                    Learn more
                    <ArrowUpRight aria-hidden="true" />
                  </Button>
                </div>
              </div>
              <p className="mx-auto mt-3 max-w-[440px] text-center text-xs leading-5 text-muted-foreground">
                Illustrative layout only. Final placement, policies, and rendering depend on the connected platform.
              </p>
            </div>
          </section>

          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm" aria-labelledby="review-heading">
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
              <h2 id="review-heading" className="font-semibold tracking-tight">Review before launch</h2>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">A campaign cannot be activated from this preview.</p>
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2.5 text-sm">
                <span className="flex items-center gap-2 text-muted-foreground"><CircleDollarSign className="size-4" aria-hidden="true" />Daily budget</span>
                <span className="font-medium">{formattedBudget ?? "Not set"}</span>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/40 px-3 py-2.5 text-sm">
                <span className="flex items-center gap-2 text-muted-foreground"><CalendarDays className="size-4" aria-hidden="true" />Schedule</span>
                <span className="font-medium">{startDate || "Not set"}{endDate ? ` – ${endDate}` : ""}</span>
              </div>
            </div>
            <div className="mt-4 rounded-xl border border-border p-3.5">
              <p className="flex items-center gap-2 text-sm font-medium">
                <span className="flex size-5 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  {missingFields.length === 0 ? <Check className="size-3" aria-hidden="true" /> : <span className="text-xs">{missingFields.length}</span>}
                </span>
                {missingFields.length === 0 ? "Planning fields filled" : "Planning fields to complete"}
              </p>
              {missingFields.length > 0 ? (
                <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 pl-7 text-xs text-muted-foreground">
                  {missingFields.map((field) => <li key={field}>{field}</li>)}
                </ul>
              ) : (
                <p className="mt-2 pl-7 text-xs leading-5 text-muted-foreground">
                  This only reflects fields on this screen. It is not an approval or platform validation.
                </p>
              )}
            </div>
            <Button className="mt-4 w-full" disabled title="Activation requires the connected, reviewed spend and account guard">
              <Megaphone aria-hidden="true" />
              Activate campaign
            </Button>
            <div className="mt-3 flex items-start gap-2 text-xs leading-5 text-muted-foreground">
              <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              F05-10 reporting and F05-11 spend approval are not available yet.
            </div>
          </section>
        </aside>
      </section>

      <footer className="flex flex-col gap-2 rounded-xl border border-border bg-muted/25 px-4 py-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <p>Preview values exist only in the current screen session and will reset when you leave this page.</p>
        <p className="flex items-center gap-1.5"><ShieldCheck className="size-3.5" aria-hidden="true" /> No external request or spend is made.</p>
      </footer>
    </main>
  );
}
