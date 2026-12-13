import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, Building2, Check, Clock3, History, LockKeyhole, Plus, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewIntro, PreviewPage, SectionTitle } from "./PreviewPrimitives";
import { PreviewNotice as SharedPreviewNotice } from "@/features/preview/PreviewNotice";

type Tab = "profile" | "memory";

export default function BrainPreviewPage() {
  const { t } = useTranslation("intelligence");
  const [tab, setTab] = useState<Tab>("profile");
  const [companyName, setCompanyName] = useState("");
  const [summary, setSummary] = useState("");
  const [tone, setTone] = useState("");
  const [policy, setPolicy] = useState("");

  return (
    <PreviewPage>
      <PreviewIntro
        eyebrow={t("brain.eyebrow")}
        title={t("brain.title")}
        description={t("brain.description")}
        featureIds={["F03-02", "F06-01"]}
        action={<Button disabled><ShieldCheck /> {t("brain.approveChanges")}</Button>}
      />
      <SharedPreviewNotice featureIds={["F03-02", "F06-01"]} />

      <div className="flex flex-wrap gap-2 border-b pb-3" role="tablist" aria-label={t("brain.knowledgeSections")}>
        <TabButton active={tab === "profile"} onClick={() => setTab("profile")} icon={<Building2 />}>{t("brain.profileTab")}</TabButton>
        <TabButton active={tab === "memory"} onClick={() => setTab("memory")} icon={<BookOpen />}>{t("brain.memoryTab")}</TabButton>
      </div>

      {tab === "profile" ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(18rem,0.7fr)]">
          <section className="rounded-xl border bg-card p-4 sm:p-5" aria-label={t("brain.companyProfile")}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <SectionTitle title={t("brain.companyProfile")} description={t("brain.profileEditsLocal")} />
              <Badge variant="outline">{t("brain.noApprovedProfile")}</Badge>
            </div>
            <form className="mt-4 space-y-4" onSubmit={(event) => event.preventDefault()}>
              <Field label={t("brain.companyName")} htmlFor="brain-company-name" hint={t("brain.companyNameHint")}>
                <input id="brain-company-name" value={companyName} onChange={(event) => setCompanyName(event.target.value)} placeholder={t("brain.companyNamePlaceholder")} className={inputStyle} />
              </Field>
              <Field label={t("brain.businessSummary")} htmlFor="brain-company-summary" hint={t("brain.businessSummaryHint")}>
                <textarea id="brain-company-summary" value={summary} onChange={(event) => setSummary(event.target.value)} placeholder={t("brain.businessSummaryPlaceholder")} rows={4} className={`${inputStyle} h-auto resize-y py-2`} />
              </Field>
              <div className="grid gap-4 md:grid-cols-2">
                <Field label={t("brain.brandTone")} htmlFor="brain-company-tone" hint={t("brain.brandToneHint")}>
                  <input id="brain-company-tone" value={tone} onChange={(event) => setTone(event.target.value)} placeholder={t("brain.brandTonePlaceholder")} className={inputStyle} />
                </Field>
                <Field label={t("brain.communicationPolicy")} htmlFor="brain-company-policy" hint={t("brain.communicationPolicyHint")}>
                  <input id="brain-company-policy" value={policy} onChange={(event) => setPolicy(event.target.value)} placeholder={t("brain.communicationPolicyPlaceholder")} className={inputStyle} />
                </Field>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <p className="flex items-center gap-2 text-xs text-muted-foreground"><LockKeyhole className="size-3.5" /> {t("brain.unsavedOrApproved")}</p>
                <Button disabled aria-label={t("brain.saveProfileDraft")}>{t("brain.saveProfileDraft")}</Button>
              </div>
            </form>
          </section>

          <aside className="space-y-4">
            <section className="rounded-xl border bg-card p-4" aria-labelledby="brain-approval-title">
              <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><ShieldCheck aria-hidden="true" className="size-5" /></div>
              <h2 id="brain-approval-title" className="mt-4 text-base font-semibold">{t("brain.approvalKeepsStable")}</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{t("brain.approvalDescription")}</p>
              <div className="mt-4 flex items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground"><History aria-hidden="true" className="size-4" /> {t("brain.revisionHistoryUnavailable")}</div>
            </section>
            <section className="rounded-xl border bg-card p-4">
              <SectionTitle title={t("brain.usefulInputs")} description={t("brain.usefulInputsDescription")} />
              <ul className="mt-4 space-y-3 text-sm">
                <ChecklistItem>{t("brain.verifiedCompanyDescription")}</ChecklistItem>
                <ChecklistItem>{t("brain.voiceAndLanguageGuidance")}</ChecklistItem>
                <ChecklistItem>{t("brain.escalationAndClaimRules")}</ChecklistItem>
              </ul>
            </section>
          </aside>
        </div>
      ) : (
        <section className="rounded-xl border bg-card p-4 sm:p-5" aria-label={t("brain.memoryAndRevisionHistory")}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <SectionTitle title={t("brain.memoryAndRevisionHistory")} description={t("brain.memoryDescription")} />
            <div className="flex gap-2">
              <Button variant="outline" disabled><Plus /> {t("brain.proposeMemory")}</Button>
              <Button disabled aria-label={t("brain.approveMemory")}>{t("brain.approveMemory")}</Button>
            </div>
          </div>
          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <MemoryStep icon={<BookOpen />} title={t("brain.captureProposal")} description={t("brain.captureProposalDescription")} />
            <MemoryStep icon={<ShieldCheck />} title={t("brain.reviewSource")} description={t("brain.reviewSourceDescription")} />
            <MemoryStep icon={<Clock3 />} title={t("brain.keepRevisions")} description={t("brain.keepRevisionsDescription")} />
          </div>
          <div className="mt-4 flex min-h-36 flex-col items-center justify-center rounded-xl border border-dashed px-5 py-6 text-center">
            <div className="flex size-10 items-center justify-center rounded-xl bg-muted"><BookOpen className="size-5 text-muted-foreground" /></div>
            <h3 className="mt-3 text-sm font-semibold">{t("brain.noMemoryRecords")}</h3>
            <p className="mt-1 max-w-lg text-sm leading-6 text-muted-foreground">{t("brain.memoryNotConnected")}</p>
          </div>
        </section>
      )}
    </PreviewPage>
  );
}

const inputStyle = "h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50";

function Field({ label, htmlFor, hint, children }: { label: string; htmlFor: string; hint: string; children: ReactNode }) {
  return <div className="space-y-2"><label htmlFor={htmlFor} className="text-sm font-medium">{label}</label>{children}<p className="text-xs text-muted-foreground">{hint}</p></div>;
}

function TabButton({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: ReactNode; children: ReactNode }) {
  return <button type="button" role="tab" aria-selected={active} onClick={onClick} className={`inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>{icon}{children}</button>;
}

function ChecklistItem({ children }: { children: string }) {
  return <li className="flex items-center gap-2 text-muted-foreground"><Check aria-hidden="true" className="size-4 text-primary" />{children}</li>;
}

function MemoryStep({ icon, title, description }: { icon: ReactNode; title: string; description: string }) {
  return <article className="rounded-xl border bg-background p-4"><span className="flex size-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">{icon}</span><h3 className="mt-3 text-sm font-semibold">{title}</h3><p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p></article>;
}
