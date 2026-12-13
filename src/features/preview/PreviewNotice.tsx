import { Eye, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/** Shared disclosure used by screen-only previews whose owning features are blocked. */
export function PreviewNotice({
  detail = "Connected data, persistence, and external actions are not available on this screen yet.",
  label = "UI preview",
  featureIds = [],
}: {
  detail?: string;
  label?: string;
  featureIds?: readonly string[];
}) {
  return (
    <aside
      aria-label="Preview status"
      className="flex flex-col gap-3 rounded-xl border border-sky-200 bg-sky-50/80 px-4 py-3 text-sky-950 sm:flex-row sm:items-center sm:justify-between dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-100"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-white/80 text-sky-700 dark:bg-sky-900/50 dark:text-sky-200">
          <Eye aria-hidden="true" className="size-4" />
        </span>
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold">Preview only</p>
            <Badge variant="outline" className="border-sky-300 text-sky-800 dark:border-sky-700 dark:text-sky-200">
              {label}
            </Badge>
          </div>
          <p className="text-xs leading-5 text-sky-900/80 dark:text-sky-100/75">{detail}</p>
          {featureIds.length > 0 ? (
            <p className="pt-1 text-[11px] text-sky-800/70 dark:text-sky-200/70">
              Feature scope: {featureIds.join(" · ")}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex items-center gap-2 text-xs font-medium text-sky-800 dark:text-sky-200">
        <ShieldAlert aria-hidden="true" className="size-4 shrink-0" />
        <span>Actions stay local</span>
      </div>
    </aside>
  );
}
