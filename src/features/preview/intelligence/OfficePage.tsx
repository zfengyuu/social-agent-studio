import { ArrowUpRight, Bot, BriefcaseBusiness, CircleHelp, Compass, Megaphone, MessageCircle, Newspaper, UsersRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewIntro, PreviewPage, SectionTitle } from "./PreviewPrimitives";
import { PreviewNotice } from "@/features/preview/PreviewNotice";

const roles = [
  {
    name: "CEO",
    team: "Coordination",
    icon: Compass,
    tone: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
    description: "Reviews the workspace brief and routes approved work to the right role.",
    boundary: "Cannot expand an approved plan or grant tools.",
  },
  {
    name: "Media",
    team: "Content",
    icon: Newspaper,
    tone: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
    description: "Prepares content drafts from approved company and product facts.",
    boundary: "Draft only; no publishing or media generation.",
  },
  {
    name: "Marketing",
    team: "Research",
    icon: Megaphone,
    tone: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
    description: "Organizes research questions and proposes a reviewable campaign brief.",
    boundary: "No audience targeting or external campaign actions.",
  },
  {
    name: "CSKH",
    team: "Customer care",
    icon: MessageCircle,
    tone: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    description: "Drafts a response for a person to review when a supported inbox exists.",
    boundary: "Human review required; cannot send messages.",
  },
];

export default function OfficePreviewPage() {
  return (
    <PreviewPage>
      <PreviewIntro
        eyebrow="Intelligence / Office"
        title="Agent office"
        description="A role-based layout for organizing future agent work, with each role constrained by the same workspace approvals and tool allowlist."
        featureIds={["F06-02", "F03-08"]}
        action={<Button variant="outline" disabled><UsersRound /> Manage roles</Button>}
      />
      <PreviewNotice featureIds={["F06-02"]} />

      <section className="rounded-2xl border bg-card p-5 sm:p-6" aria-label="Illustrative agent role layout">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Badge variant="outline" className="mb-3">Illustrative role layout</Badge>
            <SectionTitle title="A small team, clear boundaries" description="These cards describe a possible setup. They are not configured agents or running tasks." />
          </div>
          <div className="flex items-center gap-2 rounded-xl border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <Bot aria-hidden="true" className="size-4" /> No live agent status
          </div>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {roles.map((role) => {
            const Icon = role.icon;
            return (
              <article key={role.name} className="flex min-h-64 flex-col rounded-xl border bg-background p-4 transition-colors hover:bg-muted/20" aria-label={`${role.name} role preview`}>
                <div className="flex items-start justify-between gap-3">
                  <span className={`flex size-11 items-center justify-center rounded-xl ${role.tone}`}><Icon aria-hidden="true" className="size-5" /></span>
                  <Badge variant="outline">Not configured</Badge>
                </div>
                <p className="mt-5 text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{role.team}</p>
                <h3 className="mt-1 text-xl font-semibold">{role.name}</h3>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{role.description}</p>
                <div className="mt-auto border-t pt-4">
                  <p className="flex gap-2 text-xs leading-5 text-muted-foreground"><CircleHelp aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />{role.boundary}</p>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_0.8fr]">
        <section className="rounded-2xl border bg-card p-5 sm:p-6" aria-label="Agent task board preview">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted"><BriefcaseBusiness className="size-5 text-muted-foreground" /></div>
            <div className="flex-1">
              <SectionTitle title="Task board" description="Only persisted queue state can appear here once the office is connected." trailing={<Badge variant="secondary">Unavailable</Badge>} />
              <div className="mt-5 flex min-h-36 flex-col items-center justify-center rounded-xl border border-dashed px-5 py-7 text-center">
                <p className="text-sm font-medium">No agent task data</p>
                <p className="mt-1 max-w-md text-sm leading-6 text-muted-foreground">The office does not simulate assignments or progress. Review the actual job queue for locally persisted work.</p>
                <a className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline" href="#/jobs">Open job queue <ArrowUpRight aria-hidden="true" className="size-3.5" /></a>
              </div>
            </div>
          </div>
        </section>
        <aside className="rounded-2xl border bg-card p-5 sm:p-6" aria-labelledby="office-permissions-title">
          <SectionTitle title="Permission model" description="Roles are guidance, not authorization." />
          <ul className="mt-4 space-y-3 text-sm">
            <Rule>Workspace scope stays fixed</Rule>
            <Rule>Only registered tools may run</Rule>
            <Rule>External writes need exact approval</Rule>
            <Rule>Human handoff cannot be bypassed</Rule>
          </ul>
        </aside>
      </div>
    </PreviewPage>
  );
}

function Rule({ children }: { children: string }) {
  return <li className="flex items-start gap-2.5 rounded-lg border bg-muted/20 px-3 py-2.5"><span aria-hidden="true" className="mt-1 size-1.5 rounded-full bg-primary" />{children}</li>;
}
