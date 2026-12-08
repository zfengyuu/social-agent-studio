import type { ReactNode } from "react";
import {
  Activity,
  Blocks,
  CircleHelp,
  Layers3,
  LayoutDashboard,
  Palette,
  PanelTop,
} from "lucide-react";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeToggle } from "@/components/theme-toggle";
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
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from "@/components/ui/sidebar";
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
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { toast } from "sonner";

function PreviewSectionLink({
  href,
  label,
  active = false,
  children,
}: {
  href: string;
  label: string;
  active?: boolean;
  children: ReactNode;
}) {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        render={<a href={href} aria-label={label} />}
      >
        {children}
        <span>{label}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

function FoundationPreview() {
  return (
    <TooltipProvider>
      <SidebarProvider className="min-h-svh bg-background text-foreground">
        <Sidebar collapsible="none" className="border-r border-sidebar-border">
          <SidebarHeader className="gap-4 px-4 py-5">
            <div className="flex items-center gap-3">
              <div className="grid size-9 place-items-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground">
                <Blocks aria-hidden="true" className="size-5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">Social Agent Studio</p>
                <p className="text-xs text-muted-foreground">Local workspace</p>
              </div>
            </div>
            <Badge variant="outline" className="w-fit">
              Foundation preview
            </Badge>
          </SidebarHeader>

          <SidebarContent className="px-2">
            <SidebarGroup>
              <SidebarGroupLabel>Page sections</SidebarGroupLabel>
              <SidebarGroupContent>
                <nav aria-label="Preview sections">
                  <SidebarMenu>
                    <PreviewSectionLink href="#foundations" label="Foundations" active>
                      <Palette aria-hidden="true" />
                    </PreviewSectionLink>
                    <PreviewSectionLink href="#components" label="Components">
                      <Layers3 aria-hidden="true" />
                    </PreviewSectionLink>
                    <PreviewSectionLink href="#states" label="States">
                      <Activity aria-hidden="true" />
                    </PreviewSectionLink>
                  </SidebarMenu>
                </nav>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>

          <SidebarFooter className="px-4 py-4">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span
                aria-hidden="true"
                className="size-2 rounded-full bg-emerald-600"
              />
              UI examples stay local
            </div>
          </SidebarFooter>
        </Sidebar>

        <SidebarInset>
          <header className="flex min-h-16 items-center justify-between border-b border-border px-5 lg:px-8">
            <nav aria-label="Breadcrumb">
              <ol className="flex items-center gap-2 text-sm">
                <li className="text-muted-foreground">Foundation</li>
                <li aria-hidden="true" className="text-muted-foreground">
                  /
                </li>
                <li aria-current="page" className="font-medium">
                  Design system
                </li>
              </ol>
            </nav>
            <ThemeToggle />
          </header>

          <main className="mx-auto w-full max-w-6xl space-y-8 p-5 lg:space-y-10 lg:p-8">
            <section
              id="foundations"
              aria-labelledby="page-title"
              className="space-y-3"
            >
              <div className="flex items-center gap-2 text-sm font-medium text-primary">
                <PanelTop aria-hidden="true" className="size-4" />
                Visual foundation
              </div>
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="max-w-2xl space-y-2">
                  <h1
                    id="page-title"
                    className="text-3xl font-semibold tracking-tight sm:text-4xl"
                  >
                    Design system foundation
                  </h1>
                  <p className="text-sm leading-6 text-muted-foreground sm:text-base">
                    Reusable, keyboard-friendly building blocks for the local
                    workspace. This page previews interface components only.
                  </p>
                </div>
                <Badge variant="secondary">No social actions</Badge>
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
                      Buttons and status
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Variants use semantic colors and visible keyboard focus.
                    </p>
                  </div>
                  <Badge variant="outline">Local preview</Badge>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button>Primary</Button>
                  <Button variant="secondary">Secondary</Button>
                  <Button variant="outline">Outline</Button>
                  <Button variant="ghost">Quiet</Button>
                  <Button variant="destructive">Destructive</Button>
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
                          Workspace shell
                        </span>
                      </div>
                      <Badge>Preview</Badge>
                    </div>
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">
                      This status describes the local interface only.
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-background p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <CircleHelp
                          aria-hidden="true"
                          className="size-4 text-muted-foreground"
                        />
                        <span className="text-sm font-medium">Integrations</span>
                      </div>
                      <Badge variant="secondary">Not connected</Badge>
                    </div>
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">
                      No account or provider data is loaded in this preview.
                    </p>
                  </div>
                </div>

                <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-5">
                  <Dialog>
                    <DialogTrigger
                      render={<Button variant="outline">Open dialog</Button>}
                    />
                    <DialogContent>
                      <DialogHeader>
                        <DialogTitle>Dialog preview</DialogTitle>
                        <DialogDescription>
                          Escape closes this local dialog and returns focus to
                          its trigger.
                        </DialogDescription>
                      </DialogHeader>
                      <div className="rounded-lg bg-muted p-4 text-sm text-muted-foreground">
                        This is a component behavior preview; it does not save
                        or send data.
                      </div>
                    </DialogContent>
                  </Dialog>

                  <Sheet>
                    <SheetTrigger
                      render={<Button variant="secondary">Open detail sheet</Button>}
                    />
                    <SheetContent side="right">
                      <SheetHeader>
                        <SheetTitle>Detail sheet preview</SheetTitle>
                        <SheetDescription>
                          A local side panel for future reviewed detail views.
                        </SheetDescription>
                      </SheetHeader>
                      <div className="px-4 text-sm leading-6 text-muted-foreground">
                        The panel closes with Escape and keeps keyboard focus
                        contained.
                      </div>
                    </SheetContent>
                  </Sheet>

                  <Button
                    variant="ghost"
                    onClick={() =>
                      toast("This preview notification stays in this window.")
                    }
                  >
                    Show local toast
                  </Button>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-card p-5 shadow-sm sm:p-6">
                <div className="mb-4">
                  <h2 className="text-lg font-semibold tracking-tight">
                    Component table
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Rows describe components in this page, not user records.
                  </p>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Component</TableHead>
                      <TableHead>Behavior</TableHead>
                      <TableHead className="text-right">Theme</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow>
                      <TableCell className="font-medium">Dialog</TableCell>
                      <TableCell>Keyboard focus</TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        Semantic
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium">Sidebar</TableCell>
                      <TableCell>Section links</TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        Semantic
                      </TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell className="font-medium">Toast</TableCell>
                      <TableCell>Local notice</TableCell>
                      <TableCell className="text-right text-muted-foreground">
                        Semantic
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
                <p className="mt-3 text-xs text-muted-foreground">
                  Example component descriptions; no project data is stored here.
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
                  Empty, loading, and error states
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Reusable state patterns explain what the interface knows and
                  what happens next.
                </p>
              </div>

              <div className="grid gap-4 lg:grid-cols-3">
                <Empty className="min-h-52 border border-dashed bg-card">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <Blocks aria-hidden="true" />
                    </EmptyMedia>
                    <EmptyTitle>No connected data</EmptyTitle>
                    <EmptyDescription>
                      This component preview reads and stores no account data.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>

                <div
                  role="status"
                  aria-label="Loading state preview"
                  className="flex min-h-52 flex-col justify-center gap-4 rounded-xl border border-border bg-card p-5"
                >
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <Spinner aria-label="Loading preview" />
                    Loading state preview
                  </div>
                  <Skeleton className="h-3 w-4/5" />
                  <Skeleton className="h-3 w-3/5" />
                  <Skeleton className="h-10 w-full" />
                </div>

                <Alert variant="destructive" className="min-h-52 content-center">
                  <AlertTitle>Example error presentation</AlertTitle>
                  <AlertDescription>
                    This is a static visual example. No request was made and no
                    data was lost.
                  </AlertDescription>
                </Alert>
              </div>
            </section>

            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-xs text-muted-foreground">
              <span>Local-first interface foundation</span>
              <span>Design system preview · No external actions</span>
            </footer>
          </main>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}

function App() {
  return (
    <ThemeProvider>
      <FoundationPreview />
      <Toaster position="bottom-right" />
    </ThemeProvider>
  );
}

export default App;
