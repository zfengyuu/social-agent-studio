import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { BookOpenText, Check, Code2, FileCheck2, Filter, LockKeyhole, Search, Shield, Sparkles, WandSparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewIntro, PreviewPage, SectionTitle } from "./PreviewPrimitives";
import { PreviewNotice } from "@/features/preview/PreviewNotice";

type SkillCategory = "all" | "research" | "content" | "review";
type SkillExample = { id: string; nameKey: string; category: Exclude<SkillCategory, "all">; icon: ReactNode; summaryKey: string; guidanceKeys: string[] };

const examples: SkillExample[] = [
  {
    id: "research-outline",
    nameKey: "skills.examples.researchOutline.name",
    category: "research",
    icon: <BookOpenText />,
    summaryKey: "skills.examples.researchOutline.summary",
    guidanceKeys: ["skills.examples.researchOutline.guidance.citeSources", "skills.examples.researchOutline.guidance.markUnknown", "skills.examples.researchOutline.guidance.requestReview"],
  },
  {
    id: "content-draft",
    nameKey: "skills.examples.contentDraft.name",
    category: "content",
    icon: <WandSparkles />,
    summaryKey: "skills.examples.contentDraft.summary",
    guidanceKeys: ["skills.examples.contentDraft.guidance.approvedFacts", "skills.examples.contentDraft.guidance.traceableClaims", "skills.examples.contentDraft.guidance.noAutoPublish"],
  },
  {
    id: "answer-review",
    nameKey: "skills.examples.answerReview.name",
    category: "review",
    icon: <FileCheck2 />,
    summaryKey: "skills.examples.answerReview.summary",
    guidanceKeys: ["skills.examples.answerReview.guidance.escalateMissing", "skills.examples.answerReview.guidance.customerConsent", "skills.examples.answerReview.guidance.humanHandoff"],
  },
];

export default function SkillsPreviewPage() {
  const { t, i18n } = useTranslation("intelligence");
  const [category, setCategory] = useState<SkillCategory>("all");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string>(examples[0].id);

  const visibleSkills = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return examples.filter((skill) => {
      const matchesCategory = category === "all" || skill.category === category;
      const matchesQuery = !normalized || `${t(skill.nameKey)} ${t(`skills.categories.${skill.category}`)} ${t(skill.summaryKey)}`.toLowerCase().includes(normalized);
      return matchesCategory && matchesQuery;
    });
  }, [category, i18n.resolvedLanguage, query, t]);
  const selectedSkill = examples.find((skill) => skill.id === selectedId);

  return (
    <PreviewPage>
      <PreviewIntro
        eyebrow={t("skills.eyebrow")}
        title={t("skills.title")}
        description={t("skills.description")}
        featureIds={["F03-08", "F03-07"]}
        action={<Button disabled><Sparkles /> {t("skills.createSkill")}</Button>}
      />
      <PreviewNotice featureIds={["F03-08"]} />

      <div className="grid gap-3 sm:grid-cols-3">
        <StatusTile icon={<BookOpenText />} label={t("skills.skillStore")} value={t("skills.notConnected")} />
        <StatusTile icon={<Shield />} label={t("skills.approvalState")} value={t("skills.unavailable")} />
        <StatusTile icon={<Code2 />} label={t("skills.toolExecution")} value={t("skills.notEnabled")} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(19rem,0.72fr)]">
        <section className="rounded-xl border bg-card p-4" aria-label={t("skills.examplesRegion")}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <SectionTitle title={t("skills.exampleGuidance")} description={t("skills.exampleGuidanceDescription")} trailing={<Badge variant="outline">{t("skills.examplesOnly")}</Badge>} />
          </div>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <label className="relative block flex-1">
              <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input type="search" aria-label={t("skills.searchLabel")} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("skills.searchPlaceholder")} className="h-9 w-full rounded-lg border border-input bg-background pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50" />
            </label>
            <label className="flex h-9 items-center gap-2 rounded-lg border border-input bg-background px-3 text-sm">
              <Filter aria-hidden="true" className="size-4 text-muted-foreground" />
              <span className="sr-only">{t("skills.filterCategory")}</span>
              <select aria-label={t("skills.filterCategory")} className="bg-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring" value={category} onChange={(event) => setCategory(event.target.value as SkillCategory)}>
                <option value="all">{t("skills.categories.all")}</option>
                <option value="research">{t("skills.categories.research")}</option>
                <option value="content">{t("skills.categories.content")}</option>
                <option value="review">{t("skills.categories.review")}</option>
              </select>
            </label>
          </div>
          <div className="mt-3 space-y-2">
            {visibleSkills.length ? visibleSkills.map((skill) => (
              <button key={skill.id} type="button" aria-pressed={selectedId === skill.id} onClick={() => setSelectedId(skill.id)} className={`w-full rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedId === skill.id ? "border-primary/50 bg-primary/5" : "hover:bg-muted/20"}`}>
                <span className="flex items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">{skill.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2"><span className="font-medium">{t(skill.nameKey)}</span><Badge variant="outline">{t("skills.exampleNotInstalled")}</Badge></span>
                    <span className="mt-1 block text-xs text-muted-foreground">{t(`skills.categories.${skill.category}`)} · {t("skills.illustrativeText")}</span>
                    <span className="mt-2 block text-sm leading-5 text-muted-foreground">{t(skill.summaryKey)}</span>
                  </span>
                </span>
              </button>
            )) : (
              <div className="flex min-h-40 flex-col items-center justify-center rounded-xl border border-dashed px-5 text-center">
                <Search aria-hidden="true" className="size-5 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">{t("skills.noExamplesFound")}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t("skills.tryAnotherFilter")}</p>
              </div>
            )}
          </div>
        </section>

        <aside className="rounded-xl border bg-card p-4 sm:p-5" aria-label={t("skills.selectedSkillPreview")}>
          {selectedSkill ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary">{selectedSkill.icon}</div>
                <Badge variant="outline">{t("skills.exampleOnly")}</Badge>
              </div>
              <p className="mt-5 text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{t(`skills.categories.${selectedSkill.category}`)}</p>
              <h2 className="mt-1 text-xl font-semibold">{t(selectedSkill.nameKey)}</h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{t(selectedSkill.summaryKey)}</p>
              <div className="mt-4 rounded-xl border bg-muted/20 p-3">
                <h3 className="text-sm font-semibold">{t("skills.guidancePreview")}</h3>
                <ul className="mt-3 space-y-2.5 text-sm text-muted-foreground">
                  {selectedSkill.guidanceKeys.map((key) => <li key={key} className="flex items-start gap-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />{t(key)}</li>)}
                </ul>
              </div>
              <div className="mt-4 space-y-3 rounded-xl border p-3">
                <p className="flex items-center gap-2 text-sm font-medium"><LockKeyhole aria-hidden="true" className="size-4 text-muted-foreground" />{t("skills.permissions")}</p>
                <p className="text-xs leading-5 text-muted-foreground">{t("skills.permissionDisclosure")}</p>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                <Button disabled aria-label={t("skills.enableSkill")}>{t("skills.enableSkill")}</Button>
                <Button variant="outline" disabled>{t("skills.compareVersions")}</Button>
              </div>
            </>
          ) : (
            <div className="flex min-h-56 flex-col items-center justify-center text-center"><BookOpenText className="size-6 text-muted-foreground" /><h2 className="mt-3 font-semibold">{t("skills.selectExample")}</h2><p className="mt-1 text-sm text-muted-foreground">{t("skills.exampleDetailPlaceholder")}</p></div>
          )}
        </aside>
      </div>
    </PreviewPage>
  );
}

function StatusTile({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return <article className="rounded-xl border bg-card p-4"><span className="flex size-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">{icon}</span><p className="mt-3 text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">{label}</p><p className="mt-1 text-lg font-semibold">{value}</p></article>;
}
