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
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-lg border border-sky-200 bg-sky-50/80 px-3 py-2 text-sky-950 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-100 lg:flex lg:flex-wrap lg:gap-x-3 lg:gap-y-1.5"
    >
      <Eye aria-hidden="true" className="row-span-2 size-4 shrink-0 text-sky-700 dark:text-sky-200 lg:row-span-1" />
      <div className="col-start-2 row-start-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-xs font-semibold">Preview only</p>
        <Badge variant="outline" className="h-5 border-sky-300 px-1.5 text-[10px] text-sky-800 dark:border-sky-700 dark:text-sky-200">
          {label}
        </Badge>
        {featureIds.length > 0 ? (
          <p className="text-[11px] text-sky-800/75 dark:text-sky-200/75">
            Feature scope: {featureIds.join(" · ")}
          </p>
        ) : null}
      </div>
      <div className="col-start-3 row-start-1 flex items-center gap-1.5 text-[11px] font-medium text-sky-800 dark:text-sky-200 lg:ml-auto">
        <ShieldAlert aria-hidden="true" className="size-3.5 shrink-0" />
        <span>Actions stay local</span>
      </div>
      <p className="col-start-2 col-end-4 row-start-2 min-w-0 text-[11px] leading-4 text-sky-900/80 dark:text-sky-100/75 lg:flex-1">{detail}</p>
    </aside>
  );
}
