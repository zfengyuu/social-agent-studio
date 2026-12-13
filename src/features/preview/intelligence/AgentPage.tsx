import { useState } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Bot, ChevronDown, CircleHelp, FileText, LockKeyhole, MessageSquareText, Plus, Send, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewIntro, PreviewPage, SectionTitle } from "./PreviewPrimitives";
import { PreviewNotice } from "@/features/preview/PreviewNotice";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatNumber } from "@/lib/locale-format";

type Mode = "Read only" | "Drafting";

export default function AgentPreviewPage() {
  const { t, i18n } = useTranslation("intelligence");
  const locale = uiLocaleFromLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [mode, setMode] = useState<Mode>("Read only");
  const [prompt, setPrompt] = useState("");
  const modeLabel = mode === "Read only" ? t("agent.modes.readOnly") : t("agent.modes.drafting");

  return (
    <PreviewPage>
      <PreviewIntro
        eyebrow={t("agent.eyebrow")}
        title={t("agent.title")}
        description={t("agent.description")}
        featureIds={["F03-06", "F03-01", "F03-03"]}
        action={<Button disabled aria-label={t("agent.createSessionAria")}><Plus /> {t("agent.newSession")}</Button>}
      />
      <PreviewNotice featureIds={["F03-06"]} />

      <div className="grid min-h-[28rem] gap-4 xl:grid-cols-[17rem_minmax(0,1fr)]">
        <aside className="flex flex-col rounded-xl border bg-card p-4" aria-label={t("agent.sessions")}>
          <div className="flex items-center justify-between gap-3">
            <SectionTitle title={t("agent.conversations")} description={t("agent.savedInWorkspace")} />
            <Button variant="outline" size="icon" disabled aria-label={t("agent.addConversationAria")}><Plus /></Button>
          </div>
          <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed px-5 py-6 text-center">
            <div className="mb-3 flex size-10 items-center justify-center rounded-xl bg-muted"><MessageSquareText className="size-5 text-muted-foreground" /></div>
            <p className="text-sm font-medium">{t("agent.noSavedConversations")}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("agent.conversationHistoryPending")}</p>
          </div>
          <div className="mt-4 flex items-center gap-2 border-t pt-4 text-xs text-muted-foreground">
            <LockKeyhole className="size-3.5" /> {t("agent.noConversationData")}
          </div>
        </aside>

        <section className="flex min-h-[28rem] min-w-0 flex-col overflow-hidden rounded-xl border bg-card" aria-label={t("agent.conversationPreview")}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Bot className="size-5" /></div>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold">{t("agent.newConversation")}</h2>
                <p className="text-xs text-muted-foreground">{t("agent.noSessionStarted")}</p>
              </div>
            </div>
            <label className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
              <span className="text-muted-foreground">{t("agent.mode")}</span>
              <select
                aria-label={t("agent.conversationMode")}
                className="max-w-28 bg-transparent font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={mode}
                onChange={(event) => setMode(event.target.value as Mode)}
              >
                <option value="Read only">{t("agent.modes.readOnly")}</option>
                <option value="Drafting">{t("agent.modes.drafting")}</option>
              </select>
              <ChevronDown aria-hidden="true" className="size-3 text-muted-foreground" />
            </label>
          </div>

          <div className="flex flex-1 flex-col items-center justify-center px-6 py-8 text-center">
            <div className="flex size-14 items-center justify-center rounded-xl border bg-muted/60"><Sparkles className="size-6 text-muted-foreground" /></div>
            <Badge variant="outline" className="mt-4">{t("agent.modeSelected", { mode: modeLabel })}</Badge>
            <h3 className="mt-3 text-lg font-semibold">{t("agent.startWithQuestion")}</h3>
            <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
              {t("agent.prerequisites")}
            </p>
            <div className="mt-4 grid w-full max-w-2xl gap-2 text-left sm:grid-cols-3">
              <Prerequisite icon={<CircleHelp />} title={t("agent.provider")} detail={t("agent.configureInIntegrations")} />
              <Prerequisite icon={<FileText />} title={t("agent.knowledge")} detail={t("agent.approveCompanyFacts")} />
              <Prerequisite icon={<LockKeyhole />} title={t("agent.tools")} detail={t("agent.allowlistedAndReviewed")} />
            </div>
          </div>

          <div className="border-t bg-muted/20 p-4">
            <label htmlFor="agent-prompt" className="sr-only">{t("agent.writeMessage")}</label>
            <textarea
              id="agent-prompt"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder={t("agent.messagePlaceholder")}
              className="min-h-24 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">{t("agent.messageLocalOnly")}</p>
              <div className="flex items-center gap-3">
                <span className="text-xs text-muted-foreground">{t("agent.characterCount", {
                  count: formatNumber(prompt.length, locale),
                  limit: formatNumber(4000, locale),
                })}</span>
                <Button disabled aria-label={t("agent.sendMessage")}><Send /> {t("agent.sendMessage")}</Button>
              </div>
            </div>
          </div>
        </section>
      </div>
    </PreviewPage>
  );
}

function Prerequisite({ icon, title, detail }: { icon: ReactNode; title: string; detail: string }) {
  return (
    <div className="rounded-xl border bg-background p-3">
      <div className="flex items-center gap-2 text-sm font-medium">{icon}{title}</div>
      <p className="mt-1 pl-6 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}
