import { ArrowUpRight, Bot, BriefcaseBusiness, CircleHelp, Compass, Megaphone, MessageCircle, Newspaper, UsersRound } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewIntro, PreviewPage, SectionTitle } from "./PreviewPrimitives";
import { PreviewNotice } from "@/features/preview/PreviewNotice";

const roles = [
  {
    key: "ceo",
    nameKey: "office.roles.ceo.name",
    teamKey: "office.roles.ceo.team",
    icon: Compass,
    descriptionKey: "office.roles.ceo.description",
    boundaryKey: "office.roles.ceo.boundary",
  },
  {
    key: "media",
    nameKey: "office.roles.media.name",
    teamKey: "office.roles.media.team",
    icon: Newspaper,
    descriptionKey: "office.roles.media.description",
    boundaryKey: "office.roles.media.boundary",
  },
  {
    key: "marketing",
    nameKey: "office.roles.marketing.name",
    teamKey: "office.roles.marketing.team",
    icon: Megaphone,
    descriptionKey: "office.roles.marketing.description",
    boundaryKey: "office.roles.marketing.boundary",
  },
  {
    key: "customerCare",
    nameKey: "office.roles.customerCare.name",
    teamKey: "office.roles.customerCare.team",
    icon: MessageCircle,
    descriptionKey: "office.roles.customerCare.description",
    boundaryKey: "office.roles.customerCare.boundary",
  },
] as const;

export default function OfficePreviewPage() {
  const { t } = useTranslation("intelligence");
  return (
    <PreviewPage>
      <PreviewIntro
        eyebrow={t("office.eyebrow")}
        title={t("office.title")}
        description={t("office.description")}
        featureIds={["F06-02", "F03-08"]}
        action={<Button variant="outline" disabled><UsersRound /> {t("office.manageRoles")}</Button>}
      />
      <PreviewNotice featureIds={["F06-02"]} />

        <section className="rounded-xl border bg-card p-4 sm:p-5" aria-label={t("office.roleLayout")}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Badge variant="outline" className="mb-2">{t("office.illustrativeLayout")}</Badge>
            <SectionTitle title={t("office.teamBoundaries")} description={t("office.teamBoundariesDescription")} />
          </div>
          <div className="flex items-center gap-2 rounded-xl border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <Bot aria-hidden="true" className="size-4" /> {t("office.noLiveStatus")}
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {roles.map((role) => {
            const Icon = role.icon;
            return (
            <article key={role.key} className="flex min-h-56 flex-col rounded-xl border bg-background p-4 transition-colors hover:bg-muted/20" aria-label={t("office.rolePreview", { role: t(role.nameKey) })}>
                <div className="flex items-start justify-between gap-3">
                  <span className="flex size-11 items-center justify-center rounded-lg bg-muted text-muted-foreground"><Icon aria-hidden="true" className="size-5" /></span>
                  <Badge variant="outline">{t("office.notConfigured")}</Badge>
                </div>
                <p className="mt-4 text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">{t(role.teamKey)}</p>
                <h3 className="mt-1 text-xl font-semibold">{t(role.nameKey)}</h3>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{t(role.descriptionKey)}</p>
                <div className="mt-auto border-t pt-3">
                  <p className="flex gap-2 text-xs leading-5 text-muted-foreground"><CircleHelp aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />{t(role.boundaryKey)}</p>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_0.8fr]">
        <section className="rounded-xl border bg-card p-4 sm:p-5" aria-label={t("office.taskBoardPreview")}>
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted"><BriefcaseBusiness className="size-5 text-muted-foreground" /></div>
            <div className="flex-1">
              <SectionTitle title={t("office.taskBoard")} description={t("office.taskBoardDescription")} trailing={<Badge variant="secondary">{t("office.unavailable")}</Badge>} />
              <div className="mt-4 flex min-h-32 flex-col items-center justify-center rounded-xl border border-dashed px-5 py-6 text-center">
                <p className="text-sm font-medium">{t("office.noTaskData")}</p>
                <p className="mt-1 max-w-md text-sm leading-6 text-muted-foreground">{t("office.noTaskSimulation")}</p>
                <a className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline" href="#/jobs">{t("office.openJobQueue")} <ArrowUpRight aria-hidden="true" className="size-3.5" /></a>
              </div>
            </div>
          </div>
        </section>
        <aside className="rounded-xl border bg-card p-4 sm:p-5" aria-label={t("office.permissionModel")}>
          <SectionTitle title={t("office.permissionModel")} description={t("office.permissionModelDescription")} />
          <ul className="mt-4 space-y-3 text-sm">
            <Rule>{t("office.rules.workspaceScopeFixed")}</Rule>
            <Rule>{t("office.rules.registeredToolsOnly")}</Rule>
            <Rule>{t("office.rules.externalWritesApproved")}</Rule>
            <Rule>{t("office.rules.humanHandoffRequired")}</Rule>
          </ul>
        </aside>
      </div>
    </PreviewPage>
  );
}

function Rule({ children }: { children: string }) {
  return <li className="flex items-start gap-2.5 rounded-lg border bg-muted/20 px-3 py-2.5"><span aria-hidden="true" className="mt-1 size-1.5 rounded-full bg-primary" />{children}</li>;
}
