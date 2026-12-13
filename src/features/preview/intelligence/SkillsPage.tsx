import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { BookOpenText, Check, Code2, FileCheck2, Filter, LockKeyhole, Search, Shield, Sparkles, WandSparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewIntro, PreviewPage, SectionTitle } from "./PreviewPrimitives";
import { PreviewNotice } from "@/features/preview/PreviewNotice";

type SkillCategory = "All examples" | "Research" | "Content" | "Review";
type SkillExample = { id: string; name: string; category: Exclude<SkillCategory, "All examples">; icon: ReactNode; summary: string; guidance: string[] };

const examples: SkillExample[] = [
  {
    id: "research-outline",
    name: "Research outline",
    category: "Research",
    icon: <BookOpenText />,
    summary: "Example structure for organizing a research brief and its sources.",
    guidance: ["Cite supplied sources", "Mark unknown information", "Request human review"],
  },
  {
    id: "content-draft",
    name: "Content draft checklist",
    category: "Content",
    icon: <WandSparkles />,
    summary: "Example checklist for reviewing a draft before a person approves it.",
    guidance: ["Use only approved facts", "Keep claims traceable", "Never publish automatically"],
  },
  {
    id: "answer-review",
    name: "Answer quality review",
    category: "Review",
    icon: <FileCheck2 />,
    summary: "Example rubric for checking whether a reply needs more information.",
    guidance: ["Escalate missing facts", "Respect customer consent", "Require a human handoff"],
  },
];

export default function SkillsPreviewPage() {
  const [category, setCategory] = useState<SkillCategory>("All examples");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string>(examples[0].id);

  const visibleSkills = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return examples.filter((skill) => {
      const matchesCategory = category === "All examples" || skill.category === category;
      const matchesQuery = !normalized || `${skill.name} ${skill.category} ${skill.summary}`.toLowerCase().includes(normalized);
      return matchesCategory && matchesQuery;
    });
  }, [category, query]);
  const selectedSkill = examples.find((skill) => skill.id === selectedId);

  return (
    <PreviewPage>
      <PreviewIntro
        eyebrow="Intelligence / Skills"
        title="Skills library"
        description="Review reusable guidance as versioned content. A skill can guide an agent, but it cannot grant permissions or expand the tool scope."
        featureIds={["F03-08", "F03-07"]}
        action={<Button disabled><Sparkles /> Create skill</Button>}
      />
      <PreviewNotice featureIds={["F03-08"]} />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatusTile icon={<BookOpenText />} label="Skill store" value="Not connected" />
        <StatusTile icon={<Shield />} label="Approval state" value="Unavailable" />
        <StatusTile icon={<Code2 />} label="Tool execution" value="Not enabled" />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(19rem,0.72fr)]">
        <section className="rounded-2xl border bg-card p-4 sm:p-5" aria-label="Skills examples">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <SectionTitle title="Example guidance" description="Fixtures illustrate the library layout; none are installed or executable." trailing={<Badge variant="outline">Examples only</Badge>} />
          </div>
          <div className="mt-5 flex flex-col gap-3 sm:flex-row">
            <label className="relative block flex-1">
              <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input type="search" aria-label="Search example skills" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search example skills…" className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50" />
            </label>
            <label className="flex h-9 items-center gap-2 rounded-lg border border-input bg-background px-3 text-sm">
              <Filter aria-hidden="true" className="size-4 text-muted-foreground" />
              <span className="sr-only">Filter skill category</span>
              <select aria-label="Filter skill category" className="bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring" value={category} onChange={(event) => setCategory(event.target.value as SkillCategory)}>
                <option>All examples</option>
                <option>Research</option>
                <option>Content</option>
                <option>Review</option>
              </select>
            </label>
          </div>
          <div className="mt-4 space-y-3">
            {visibleSkills.length ? visibleSkills.map((skill) => (
              <button key={skill.id} type="button" aria-pressed={selectedId === skill.id} onClick={() => setSelectedId(skill.id)} className={`w-full rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedId === skill.id ? "border-primary/50 bg-primary/5" : "hover:bg-muted/20"}`}>
                <span className="flex items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">{skill.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2"><span className="font-medium">{skill.name}</span><Badge variant="outline">Example · not installed</Badge></span>
                    <span className="mt-1 block text-xs text-muted-foreground">{skill.category} · illustrative text</span>
                    <span className="mt-2 block text-sm leading-5 text-muted-foreground">{skill.summary}</span>
                  </span>
                </span>
              </button>
            )) : (
              <div className="flex min-h-40 flex-col items-center justify-center rounded-xl border border-dashed px-5 text-center">
                <Search aria-hidden="true" className="size-5 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">No example skills found</p>
                <p className="mt-1 text-xs text-muted-foreground">Try another search or category.</p>
              </div>
            )}
          </div>
        </section>

        <aside className="rounded-2xl border bg-card p-5 sm:p-6" aria-label="Selected skill preview">
          {selectedSkill ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">{selectedSkill.icon}</div>
                <Badge variant="outline">Example only</Badge>
              </div>
              <p className="mt-5 text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{selectedSkill.category}</p>
              <h2 className="mt-1 text-xl font-semibold">{selectedSkill.name}</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{selectedSkill.summary}</p>
              <div className="mt-5 rounded-xl border bg-muted/20 p-4">
                <h3 className="text-sm font-semibold">Guidance preview</h3>
                <ul className="mt-3 space-y-2.5 text-sm text-muted-foreground">
                  {selectedSkill.guidance.map((item) => <li key={item} className="flex items-start gap-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />{item}</li>)}
                </ul>
              </div>
              <div className="mt-5 space-y-3 rounded-xl border p-4">
                <p className="flex items-center gap-2 text-sm font-medium"><LockKeyhole aria-hidden="true" className="size-4 text-muted-foreground" />Permissions</p>
                <p className="text-xs leading-5 text-muted-foreground">This example declares no tools and grants no account, browser, or network access. Permission review is not connected.</p>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                <Button disabled aria-label="Enable selected skill">Enable selected skill</Button>
                <Button variant="outline" disabled>Compare versions</Button>
              </div>
            </>
          ) : (
            <div className="flex min-h-72 flex-col items-center justify-center text-center"><BookOpenText className="size-6 text-muted-foreground" /><h2 className="mt-3 font-semibold">Select an example</h2><p className="mt-1 text-sm text-muted-foreground">The example detail will appear here.</p></div>
          )}
        </aside>
      </div>
    </PreviewPage>
  );
}

function StatusTile({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return <article className="rounded-xl border bg-card p-4"><span className="flex size-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">{icon}</span><p className="mt-3 text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold">{value}</p></article>;
}
