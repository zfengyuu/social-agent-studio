import { Eye, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";

/** Shared disclosure used by screen-only previews whose owning features are blocked. */
export function PreviewNotice({
  detail,
  label,
  featureIds = [],
}: {
  detail?: string;
  label?: string;
  featureIds?: readonly string[];
}) {
  const { t } = useTranslation("common");
  const detailText = detail ?? t("preview.detail");
  const labelText = label ?? t("preview.label");
  return (
    <aside
      aria-label={t("preview.statusLabel")}
      className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-muted/50 px-3 py-2 text-foreground lg:flex lg:flex-wrap lg:gap-x-3 lg:gap-y-1.5"
    >
      <Eye aria-hidden="true" className="row-span-2 size-4 shrink-0 text-muted-foreground lg:row-span-1" />
      <div className="col-start-2 row-start-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <p className="text-xs font-semibold">{t("preview.heading")}</p>
        <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
          {labelText}
        </Badge>
        {featureIds.length > 0 ? (
          <p className="text-[11px] text-muted-foreground">
            {t("preview.featureScope", { features: featureIds.join(" · ") })}
          </p>
        ) : null}
      </div>
      <div className="col-start-3 row-start-1 flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground lg:ml-auto">
        <ShieldAlert aria-hidden="true" className="size-3.5 shrink-0" />
        <span>{t("preview.actionsLocal")}</span>
      </div>
      <p className="col-start-2 col-end-4 row-start-2 min-w-0 text-[11px] leading-4 text-muted-foreground lg:flex-1">{detailText}</p>
    </aside>
  );
}
