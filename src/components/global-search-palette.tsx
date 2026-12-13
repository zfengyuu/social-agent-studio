import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { routeHref, routeRegistry } from "@/routes/registry";

export function GlobalSearchPalette() {
  const { t } = useTranslation("navigation");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const results = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return routeRegistry.filter((route) => {
      if (!route.navigation) return false;
      if (!normalizedQuery) return true;

      const searchableText = [
        t(route.labelKey),
        t(`groups.${route.groupKey}`),
        route.path,
        ...route.featureIds,
      ]
        .join(" ")
        .toLowerCase();
      return searchableText.includes(normalizedQuery);
    });
  }, [query, t]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        setOpen(true);
      }
    }

    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) setQuery("");
  }

  function selectFirstImplementedResult() {
    const route = results.find((item) => item.implemented);
    if (!route) return;

    window.location.hash = routeHref(route.path);
    handleOpenChange(false);
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="gap-2 text-muted-foreground"
        aria-label={t("openRouteSearch")}
        onClick={() => setOpen(true)}
      >
        <Search aria-hidden="true" />
        <span className="hidden sm:inline">{t("routeSearch")}</span>
        <kbd aria-label={t("shortcutHint")} className="hidden rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-medium sm:inline">
          {t("shortcut")}
        </kbd>
      </Button>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="gap-0 p-0 sm:max-w-xl">
          <DialogHeader className="border-b border-border px-4 py-4 pr-12">
            <DialogTitle>{t("routeSearch")}</DialogTitle>
            <DialogDescription>{t("searchDescription")}</DialogDescription>
          </DialogHeader>

          <div className="relative border-b border-border px-4 py-3">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-6 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              autoFocus
              aria-label={t("routeSearch")}
              className="h-10 border-0 bg-transparent pl-8 shadow-none focus-visible:ring-0"
              placeholder={t("searchPlaceholder")}
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  selectFirstImplementedResult();
                }
              }}
            />
          </div>

          <div className="max-h-[min(60vh,24rem)] overflow-y-auto p-2">
            {results.length === 0 ? (
              <p role="status" className="px-3 py-8 text-center text-sm text-muted-foreground">
                {t("noRoutesFound")}
              </p>
            ) : (
              <ul aria-label={t("routeResults")} className="grid gap-1">
                {results.map((route) => (
                  <li key={route.path}>
                    {route.implemented ? (
                      <a
                        href={routeHref(route.path)}
                        onClick={() => handleOpenChange(false)}
                        className="flex min-h-12 items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-foreground">
                            {t(route.labelKey)}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {t(`groups.${route.groupKey}`)} · {route.path}
                          </span>
                        </span>
                        {route.previewOnly ? (
                          <Badge variant="outline" className="shrink-0">{t("preview")}</Badge>
                        ) : (
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {t("open")}
                          </span>
                        )}
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled
                        className="flex min-h-12 w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm opacity-60"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-foreground">
                            {t(route.labelKey)}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {t(`groups.${route.groupKey}`)} · {route.path}
                          </span>
                        </span>
                        <Badge variant="outline" className="shrink-0">
                          {t("notImplemented")}
                        </Badge>
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
