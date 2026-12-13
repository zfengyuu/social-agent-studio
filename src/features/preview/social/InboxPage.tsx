import { useState } from "react";
import { ArrowDownUp, Inbox, Search, Send, UserRoundCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PreviewPage, PreviewPanel, SectionLabel, UnavailableMessage } from "./PreviewChrome";

const inboxViews = ["All conversations", "Needs human", "AI draft"] as const;
type InboxView = (typeof inboxViews)[number];

export default function InboxPreviewPage() {
  const [view, setView] = useState<InboxView>("All conversations");
  const [query, setQuery] = useState("");

  return (
    <PreviewPage
      eyebrow="Social · F04-10 / F04-11"
      title="Inbox & customer care"
      description="Review conversations, hand work to a person, and keep customer context in one place."
      featureIds={["F04-10", "F04-11"]}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ["Open conversations", "Not connected"],
          ["Needs a person", "Not connected"],
          ["Waiting on a reply", "Not connected"],
        ].map(([label, value]) => (
          <PreviewPanel key={label} className="p-4">
            <SectionLabel>{label}</SectionLabel>
            <p className="mt-3 text-xl font-semibold tracking-tight">{value}</p>
          </PreviewPanel>
        ))}
      </div>

      <PreviewPanel className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b p-4 lg:px-5">
          <div>
            <h2 className="font-semibold">Conversations</h2>
            <p className="mt-1 text-sm text-muted-foreground">Only connected, authorized messages will appear here.</p>
          </div>
          <Button variant="outline" disabled aria-label="Sort conversations unavailable">
            <ArrowDownUp aria-hidden="true" /> Sort
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 lg:px-5">
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Conversation filter">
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
                {item}
              </Button>
            ))}
          </div>
          <label className="relative w-full sm:max-w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input className="pl-8" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search conversations" aria-label="Search conversations" />
          </label>
        </div>
        <div className="grid min-h-[430px] lg:grid-cols-[minmax(17rem,0.8fr)_minmax(0,1.6fr)]">
          <div className="border-b lg:border-b-0 lg:border-r">
            <UnavailableMessage
              title={query ? "No matching conversations" : "No conversations loaded"}
              description={query ? `No connected messages match “${query}”.` : "Connect an approved inbox to see real messages and ownership state."}
            />
          </div>
          <div className="flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4 lg:px-5">
              <div className="flex items-center gap-3">
                <div className="flex size-9 items-center justify-center rounded-full bg-muted text-muted-foreground"><Inbox size={17} aria-hidden="true" /></div>
                <div>
                  <p className="text-sm font-medium">Conversation details</p>
                  <p className="text-xs text-muted-foreground">Select a connected conversation</p>
                </div>
              </div>
              <Badge variant="outline">No owner</Badge>
            </div>
            <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
              <div className="flex size-12 items-center justify-center rounded-2xl bg-muted/60 text-muted-foreground"><UserRoundCheck size={20} aria-hidden="true" /></div>
              <h3 className="mt-4 text-sm font-semibold">A focused place for every customer thread</h3>
              <p className="mt-1 max-w-sm text-sm leading-6 text-muted-foreground">Message history, AI drafts, consent, and handoff controls will be shown after the inbox features are connected.</p>
              <div className="mt-5 flex gap-2">
                <Button variant="outline" disabled><UserRoundCheck aria-hidden="true" /> Assign to me</Button>
                <Button disabled><Send aria-hidden="true" /> Reply</Button>
              </div>
            </div>
            <div className="border-t p-4">
              <div className="flex items-center gap-2 rounded-xl border bg-muted/20 p-3">
                <Input disabled placeholder="Reply is unavailable until messaging is implemented" aria-label="Reply message unavailable" />
                <Button disabled aria-label="Send reply unavailable"><Send aria-hidden="true" /></Button>
              </div>
              <p className="mt-2 px-1 text-xs text-muted-foreground">Reply and ownership controls are visual only; no message can be sent from this preview.</p>
            </div>
          </div>
        </div>
      </PreviewPanel>
      <div className="flex items-start gap-3 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
        <Badge variant="outline" className="shrink-0">F04-10 · F04-11</Badge>
        <p>Conversation sync, human ownership, consent records, retention, export, and outbound replies are not connected. See the UI functionality gaps note for dependencies.</p>
      </div>
    </PreviewPage>
  );
}
