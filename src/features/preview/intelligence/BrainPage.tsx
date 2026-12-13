import { useState } from "react";
import type { ReactNode } from "react";
import { BookOpen, Building2, Check, Clock3, History, LockKeyhole, Plus, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewIntro, PreviewPage, SectionTitle } from "./PreviewPrimitives";
import { PreviewNotice as SharedPreviewNotice } from "@/features/preview/PreviewNotice";

type Tab = "profile" | "memory";

export default function BrainPreviewPage() {
  const [tab, setTab] = useState<Tab>("profile");
  const [companyName, setCompanyName] = useState("");
  const [summary, setSummary] = useState("");
  const [tone, setTone] = useState("");
  const [policy, setPolicy] = useState("");

  return (
    <PreviewPage>
      <PreviewIntro
        eyebrow="Intelligence / Brain"
        title="Company brain"
        description="Keep company facts, communication rules, and reviewed memories in one traceable place for future agent sessions."
        featureIds={["F03-02", "F06-01"]}
        action={<Button disabled><ShieldCheck /> Approve changes</Button>}
      />
      <SharedPreviewNotice featureIds={["F03-02", "F06-01"]} />

      <div className="flex flex-wrap gap-2 border-b pb-3" role="tablist" aria-label="Company knowledge sections">
        <TabButton active={tab === "profile"} onClick={() => setTab("profile")} icon={<Building2 />}>Company profile</TabButton>
        <TabButton active={tab === "memory"} onClick={() => setTab("memory")} icon={<BookOpen />}>Memory & history</TabButton>
      </div>

      {tab === "profile" ? (
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(18rem,0.7fr)]">
          <section className="rounded-2xl border bg-card p-5 sm:p-6" aria-label="Company profile">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <SectionTitle title="Company profile" description="Profile edits are local to this page and disappear when you leave." />
              <Badge variant="outline">No approved profile loaded</Badge>
            </div>
            <form className="mt-6 space-y-5" onSubmit={(event) => event.preventDefault()}>
              <Field label="Company name" htmlFor="brain-company-name" hint="Used as a label only in this preview.">
                <input id="brain-company-name" value={companyName} onChange={(event) => setCompanyName(event.target.value)} placeholder="Your company name" className={inputStyle} />
              </Field>
              <Field label="Business summary" htmlFor="brain-company-summary" hint="Only verified, approved facts should be available to an agent.">
                <textarea id="brain-company-summary" value={summary} onChange={(event) => setSummary(event.target.value)} placeholder="Describe the company and what it offers…" rows={4} className={`${inputStyle} h-auto resize-y py-2`} />
              </Field>
              <div className="grid gap-5 md:grid-cols-2">
                <Field label="Brand tone" htmlFor="brain-company-tone" hint="Example: warm, concise, practical.">
                  <input id="brain-company-tone" value={tone} onChange={(event) => setTone(event.target.value)} placeholder="Add a tone guide" className={inputStyle} />
                </Field>
                <Field label="Communication policy" htmlFor="brain-company-policy" hint="Include escalation and prohibited claims.">
                  <input id="brain-company-policy" value={policy} onChange={(event) => setPolicy(event.target.value)} placeholder="Add a review policy" className={inputStyle} />
                </Field>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <p className="flex items-center gap-2 text-xs text-muted-foreground"><LockKeyhole className="size-3.5" /> Nothing here is saved or approved</p>
                <Button disabled aria-label="Save profile draft">Save profile draft</Button>
              </div>
            </form>
          </section>

          <aside className="space-y-4">
            <section className="rounded-2xl border bg-card p-5" aria-labelledby="brain-approval-title">
              <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><ShieldCheck aria-hidden="true" className="size-5" /></div>
              <h2 id="brain-approval-title" className="mt-4 text-base font-semibold">Approval keeps facts stable</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">Future revisions will be versioned. Agents will read the approved revision only, and a new draft will not change prior approvals.</p>
              <div className="mt-4 flex items-center gap-2 rounded-lg border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground"><History aria-hidden="true" className="size-4" /> Revision history is not connected</div>
            </section>
            <section className="rounded-2xl border bg-card p-5">
              <SectionTitle title="Useful inputs" description="Build a reliable source before using agent features." />
              <ul className="mt-4 space-y-3 text-sm">
                <ChecklistItem>Verified company description</ChecklistItem>
                <ChecklistItem>Voice and language guidance</ChecklistItem>
                <ChecklistItem>Escalation and claim rules</ChecklistItem>
              </ul>
            </section>
          </aside>
        </div>
      ) : (
        <section className="rounded-2xl border bg-card p-5 sm:p-6" aria-label="Memory and revision history">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <SectionTitle title="Memory & revision history" description="Each memory needs a source, review decision, and version history." />
            <div className="flex gap-2">
              <Button variant="outline" disabled><Plus /> Propose memory</Button>
              <Button disabled aria-label="Approve memory">Approve memory</Button>
            </div>
          </div>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            <MemoryStep icon={<BookOpen />} title="Capture a proposal" description="Imported content remains untrusted and cannot approve itself." />
            <MemoryStep icon={<ShieldCheck />} title="Review the source" description="A person verifies each fact before pinning it." />
            <MemoryStep icon={<Clock3 />} title="Keep revisions" description="History records the source and approval for each change." />
          </div>
          <div className="mt-6 flex min-h-44 flex-col items-center justify-center rounded-xl border border-dashed px-5 py-8 text-center">
            <div className="flex size-10 items-center justify-center rounded-xl bg-muted"><BookOpen className="size-5 text-muted-foreground" /></div>
            <h3 className="mt-3 text-sm font-semibold">No memory records displayed</h3>
            <p className="mt-1 max-w-lg text-sm leading-6 text-muted-foreground">A local memory store and source review flow are not connected, so this page does not invent company facts.</p>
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

function TabButton({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: ReactNode; children: string }) {
  return <button type="button" role="tab" aria-selected={active} onClick={onClick} className={`inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>{icon}{children}</button>;
}

function ChecklistItem({ children }: { children: string }) {
  return <li className="flex items-center gap-2 text-muted-foreground"><Check aria-hidden="true" className="size-4 text-primary" />{children}</li>;
}

function MemoryStep({ icon, title, description }: { icon: ReactNode; title: string; description: string }) {
  return <article className="rounded-xl border bg-background p-4"><span className="flex size-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">{icon}</span><h3 className="mt-3 text-sm font-semibold">{title}</h3><p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p></article>;
}
