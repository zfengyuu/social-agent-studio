import {
  Blocks,
  CircleHelp,
  LayoutDashboard,
  PanelTop,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";

export function DesignSystemPreview() {
  const { t } = useTranslation("common");
  return (
    <div className="mx-auto w-full max-w-6xl space-y-8 p-5 lg:space-y-10 lg:p-8">
      <nav aria-label={t("designSystemPreview.sections")} className="flex flex-wrap gap-2">
        {[
          ["foundations", t("designSystemPreview.nav.foundations")],
          ["components", t("designSystemPreview.nav.components")],
          ["states", t("designSystemPreview.nav.states")],
        ].map(([id, label]) => (
          <a
            key={id}
            href={`#/design-system#${id}`}
            className="rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {label}
          </a>
        ))}
      </nav>
      <section
        id="foundations"
        aria-labelledby="page-title"
        className="space-y-3"
      >
        <div className="flex items-center gap-2 text-sm font-medium text-primary">
          <PanelTop aria-hidden="true" className="size-4" />
          {t("designSystemPreview.visualFoundation")}
        </div>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl space-y-2">
            <h1
              id="page-title"
              className="text-3xl font-semibold tracking-tight sm:text-4xl"
            >
              {t("designSystemPreview.title")}
            </h1>
            <p className="text-sm leading-6 text-muted-foreground sm:text-base">
              {t("designSystemPreview.description")}
            </p>
          </div>
          <Badge variant="secondary">{t("designSystemPreview.noSocialActions")}</Badge>
        </div>
      </section>

      <section
        id="components"
        aria-labelledby="components-title"
        className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]"
      >
        <div className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2
                id="components-title"
                className="text-lg font-semibold tracking-tight"
              >
                {t("designSystemPreview.buttonsAndStatus")}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t("designSystemPreview.variantsDescription")}
              </p>
            </div>
            <Badge variant="outline">{t("designSystemPreview.localPreview")}</Badge>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button>{t("designSystemPreview.button.primary")}</Button>
            <Button variant="secondary">{t("designSystemPreview.button.secondary")}</Button>
            <Button variant="outline">{t("designSystemPreview.button.outline")}</Button>
            <Button variant="ghost">{t("designSystemPreview.button.quiet")}</Button>
            <Button variant="destructive">{t("designSystemPreview.button.destructive")}</Button>
          </div>

          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-background p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <LayoutDashboard
                    aria-hidden="true"
                    className="size-4 text-muted-foreground"
                  />
                  <span className="text-sm font-medium">
                    {t("designSystemPreview.workspaceShell")}
                  </span>
                </div>
                <Badge>{t("designSystemPreview.preview")}</Badge>
              </div>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                {t("designSystemPreview.workspaceShellDescription")}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-background p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <CircleHelp
                    aria-hidden="true"
                    className="size-4 text-muted-foreground"
                  />
                    <span className="text-sm font-medium">{t("designSystemPreview.integrations")}</span>
                </div>
                <Badge variant="secondary">{t("designSystemPreview.notConnected")}</Badge>
              </div>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                {t("designSystemPreview.integrationsDescription")}
              </p>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-5">
            <Dialog>
              <DialogTrigger
                render={<Button variant="outline">{t("designSystemPreview.openDialog")}</Button>}
              />
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>{t("designSystemPreview.dialogTitle")}</DialogTitle>
                  <DialogDescription>
                    {t("designSystemPreview.dialogDescription")}
                  </DialogDescription>
                </DialogHeader>
                <div className="rounded-lg bg-muted p-4 text-sm text-muted-foreground">
                  {t("designSystemPreview.dialogBody")}
                </div>
              </DialogContent>
            </Dialog>

            <Sheet>
              <SheetTrigger
                render={<Button variant="secondary">{t("designSystemPreview.openSheet")}</Button>}
              />
              <SheetContent side="right">
                <SheetHeader>
                  <SheetTitle>{t("designSystemPreview.sheetTitle")}</SheetTitle>
                  <SheetDescription>
                    {t("designSystemPreview.sheetDescription")}
                  </SheetDescription>
                </SheetHeader>
                <div className="px-4 text-sm leading-6 text-muted-foreground">
                  {t("designSystemPreview.sheetBody")}
                </div>
              </SheetContent>
            </Sheet>

            <Button
              variant="ghost"
              onClick={() =>
                toast(t("designSystemPreview.toastMessage"))
              }
            >
              {t("designSystemPreview.showToast")}
            </Button>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
          <div className="mb-4">
            <h2 className="text-lg font-semibold tracking-tight">
              {t("designSystemPreview.componentTable")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("designSystemPreview.componentTableDescription")}
            </p>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("designSystemPreview.columns.component")}</TableHead>
                <TableHead>{t("designSystemPreview.columns.behavior")}</TableHead>
                <TableHead className="text-right">{t("designSystemPreview.columns.theme")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell className="font-medium">Dialog</TableCell>
                <TableCell>{t("designSystemPreview.rows.dialog")}</TableCell>
                <TableCell className="text-right text-muted-foreground">{t("designSystemPreview.semantic")}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Sidebar</TableCell>
                <TableCell>{t("designSystemPreview.rows.sidebar")}</TableCell>
                <TableCell className="text-right text-muted-foreground">{t("designSystemPreview.semantic")}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell className="font-medium">Toast</TableCell>
                <TableCell>{t("designSystemPreview.rows.toast")}</TableCell>
                <TableCell className="text-right text-muted-foreground">{t("designSystemPreview.semantic")}</TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <p className="mt-3 text-xs text-muted-foreground">
            {t("designSystemPreview.tableFooter")}
          </p>
        </div>
      </section>

      <section
        id="states"
        aria-labelledby="states-title"
        className="space-y-4"
      >
        <div>
          <h2
            id="states-title"
            className="text-lg font-semibold tracking-tight"
          >
            {t("designSystemPreview.statesTitle")}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("designSystemPreview.statesDescription")}
          </p>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Empty className="min-h-52 border border-dashed bg-card">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Blocks aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>{t("designSystemPreview.noConnectedData")}</EmptyTitle>
              <EmptyDescription>
                {t("designSystemPreview.noConnectedDataDescription")}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>

          <div
            role="status"
            aria-label={t("designSystemPreview.loadingStatePreview")}
            className="flex min-h-52 flex-col justify-center gap-4 rounded-xl border border-border bg-card p-5"
          >
            <div className="flex items-center gap-2 text-sm font-medium">
              <Spinner aria-label={t("designSystemPreview.loadingPreview")} />
              {t("designSystemPreview.loadingStatePreview")}
            </div>
            <Skeleton className="h-3 w-4/5" />
            <Skeleton className="h-3 w-3/5" />
            <Skeleton className="h-10 w-full" />
          </div>

          <Alert variant="destructive" className="min-h-52 content-center">
            <AlertTitle>{t("designSystemPreview.errorTitle")}</AlertTitle>
            <AlertDescription>
              {t("designSystemPreview.errorDescription")}
            </AlertDescription>
          </Alert>
        </div>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-xs text-muted-foreground">
        <span>{t("designSystemPreview.footerTitle")}</span>
        <span>{t("designSystemPreview.footerDescription")}</span>
      </footer>
    </div>
  );
}
