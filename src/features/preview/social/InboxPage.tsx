import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDownUp, Inbox, Search, Send, UserRoundCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PreviewPage, PreviewPanel, SectionLabel, UnavailableMessage } from "./PreviewChrome";

const inboxViews = ["all", "needsHuman", "aiDraft"] as const;
type InboxView = (typeof inboxViews)[number];

export default function InboxPreviewPage() {
  const { t } = useTranslation("social");
  const [view, setView] = useState<InboxView>("all");
  const [query, setQuery] = useState("");

  return (
    <PreviewPage
      eyebrow={t("previews.inbox.eyebrow")}
      title={t("previews.inbox.title")}
      description={t("previews.inbox.description")}
      featureIds={["F04-10", "F04-11"]}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ["openConversations", "notConnected"],
          ["needsPerson", "notConnected"],
          ["waitingForReply", "notConnected"],
        ].map(([label, value]) => (
          <PreviewPanel key={label} className="p-3.5">
            <SectionLabel>{t(`previews.inbox.${label}`)}</SectionLabel>
            <p className="mt-2.5 text-lg font-semibold tracking-tight">{t(`previews.inbox.${value}`)}</p>
          </PreviewPanel>
        ))}
      </div>

      <PreviewPanel className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          <div>
            <h2 className="font-semibold">{t("previews.inbox.conversations")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{t("previews.inbox.authorizedMessagesOnly")}</p>
          </div>
          <Button variant="outline" disabled aria-label={t("previews.inbox.sortUnavailable")}>
            <ArrowDownUp aria-hidden="true" /> {t("previews.inbox.sort")}
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 lg:px-5">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label={t("previews.inbox.filterLabel")}>
            {inboxViews.map((item) => (
              <Button
                key={item}
                type="button"
                size="sm"
                variant={view === item ? "secondary" : "ghost"}
                role="tab"
                aria-selected={view === item}
                onClick={() => setView(item)}
              >
                {t(`previews.inbox.views.${item}`)}
              </Button>
            ))}
          </div>
          <label className="relative w-full sm:max-w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input className="pl-8" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("previews.inbox.searchPlaceholder")} aria-label={t("previews.inbox.searchLabel")} />
          </label>
        </div>
        <div className="grid min-h-[360px] lg:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.6fr)]">
          <div className="border-b lg:border-b-0 lg:border-r">
            <UnavailableMessage
              title={t(query ? "previews.inbox.noMatches" : "previews.inbox.noConversations")}
              description={query ? t("previews.inbox.noMatchingMessages", { query }) : t("previews.inbox.connectInbox")}
            />
          </div>
          <div className="flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
              <div className="flex items-center gap-3">
                <div className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground"><Inbox size={17} aria-hidden="true" /></div>
                <div>
                  <p className="text-sm font-medium">{t("previews.inbox.conversationDetails")}</p>
                  <p className="text-xs text-muted-foreground">{t("previews.inbox.selectConnectedConversation")}</p>
                </div>
              </div>
              <Badge variant="outline">{t("previews.inbox.noOwner")}</Badge>
            </div>
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
              <div className="flex size-12 items-center justify-center rounded-xl bg-muted text-muted-foreground"><UserRoundCheck size={20} aria-hidden="true" /></div>
              <h3 className="mt-4 text-sm font-semibold">{t("previews.inbox.focusedCustomerThreads")}</h3>
              <p className="mt-1 max-w-sm text-sm leading-6 text-muted-foreground">{t("previews.inbox.inboxFeaturesUnavailable")}</p>
              <div className="mt-5 flex gap-2">
                <Button variant="outline" disabled><UserRoundCheck aria-hidden="true" /> {t("previews.inbox.assignToMe")}</Button>
                <Button disabled><Send aria-hidden="true" /> {t("previews.inbox.reply")}</Button>
              </div>
            </div>
            <div className="border-t p-4">
              <div className="flex items-center gap-2 rounded-xl border bg-muted/20 p-3">
                <Input disabled placeholder={t("previews.inbox.replyUnavailable")} aria-label={t("previews.inbox.replyMessageUnavailable")} />
                <Button disabled aria-label={t("previews.inbox.sendReplyUnavailable")}><Send aria-hidden="true" /></Button>
              </div>
              <p className="mt-2 px-1 text-xs text-muted-foreground">{t("previews.inbox.visualOnlyDisclosure")}</p>
            </div>
          </div>
        </div>
      </PreviewPanel>
      <div className="flex items-start gap-3 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
        <Badge variant="outline" className="shrink-0">{t("previews.inbox.dependenciesBadge")}</Badge>
        <p>{t("previews.inbox.dependenciesDisclosure")}</p>
      </div>
    </PreviewPage>
  );
}
