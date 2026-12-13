import { useState } from "react";
import type { ReactNode } from "react";
import { Bot, ChevronDown, CircleHelp, FileText, LockKeyhole, MessageSquareText, Plus, Send, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewIntro, PreviewPage, SectionTitle } from "./PreviewPrimitives";
import { PreviewNotice } from "@/features/preview/PreviewNotice";

type Mode = "Read only" | "Drafting";

export default function AgentPreviewPage() {
  const [mode, setMode] = useState<Mode>("Read only");
  const [prompt, setPrompt] = useState("");

  return (
    <PreviewPage>
      <PreviewIntro
        eyebrow="Intelligence / Agent"
        title="Agent workspace"
        description="A clear workspace for reviewing questions, preparing drafts, and checking plans before any tool can run."
        featureIds={["F03-06", "F03-01", "F03-03"]}
        action={<Button disabled aria-label="Create a session"><Plus /> New session</Button>}
      />
      <PreviewNotice featureIds={["F03-06"]} />

      <div className="grid min-h-[34rem] gap-4 xl:grid-cols-[17rem_minmax(0,1fr)]">
        <aside className="flex flex-col rounded-2xl border bg-card p-4" aria-label="Agent sessions">
          <div className="flex items-center justify-between gap-3">
            <SectionTitle title="Conversations" description="Saved in this workspace" />
            <Button variant="outline" size="icon" disabled aria-label="Add conversation"><Plus /></Button>
          </div>
          <div className="mt-5 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed px-5 py-8 text-center">
            <div className="mb-3 flex size-10 items-center justify-center rounded-xl bg-muted"><MessageSquareText className="size-5 text-muted-foreground" /></div>
            <p className="text-sm font-medium">No saved conversations</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">Conversation history will appear here after local storage is implemented.</p>
          </div>
          <div className="mt-4 flex items-center gap-2 border-t pt-4 text-xs text-muted-foreground">
            <LockKeyhole className="size-3.5" /> No conversation data is loaded
          </div>
        </aside>

        <section className="flex min-h-[34rem] min-w-0 flex-col overflow-hidden rounded-2xl border bg-card" aria-label="Agent conversation preview">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Bot className="size-5" /></div>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold">New conversation</h2>
                <p className="text-xs text-muted-foreground">No agent session has been started</p>
              </div>
            </div>
            <label className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
              <span className="text-muted-foreground">Mode</span>
              <select
                aria-label="Conversation mode"
                className="max-w-28 bg-transparent font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
                value={mode}
                onChange={(event) => setMode(event.target.value as Mode)}
              >
                <option>Read only</option>
                <option>Drafting</option>
              </select>
              <ChevronDown aria-hidden="true" className="size-3 text-muted-foreground" />
            </label>
          </div>

          <div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
            <div className="flex size-14 items-center justify-center rounded-2xl border bg-muted/60"><Sparkles className="size-6 text-muted-foreground" /></div>
            <Badge variant="outline" className="mt-5">{mode} mode selected locally</Badge>
            <h3 className="mt-3 text-lg font-semibold">Start with a question</h3>
            <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
              The agent provider, company rules, product facts, and registered tools must be ready before a real session can begin.
            </p>
            <div className="mt-6 grid w-full max-w-2xl gap-2 text-left sm:grid-cols-3">
              <Prerequisite icon={<CircleHelp />} title="Provider" detail="Configure in Integrations" />
              <Prerequisite icon={<FileText />} title="Knowledge" detail="Approve company facts" />
              <Prerequisite icon={<LockKeyhole />} title="Tools" detail="Allowlisted and reviewed" />
            </div>
          </div>

          <div className="border-t bg-muted/20 p-4 sm:p-5">
            <label htmlFor="agent-prompt" className="sr-only">Write a message</label>
            <textarea
              id="agent-prompt"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="Write a message…"
              className="min-h-24 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">Text stays in this page and is not sent or saved.</p>
              <div className="flex items-center gap-3">
                <span className="text-xs text-muted-foreground">{prompt.length}/4,000</span>
                <Button disabled aria-label="Send message"><Send /> Send</Button>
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
