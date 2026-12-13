import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, ChevronLeft, ChevronRight, List, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { uiLocaleFromLanguage } from "@/i18n/locale";
import { formatDate } from "@/lib/locale-format";
import { PreviewPage, PreviewPanel, SectionLabel, UnavailableMessage } from "./PreviewChrome";

type CalendarCell = { date: Date; inMonth: boolean; today: boolean };
type CalendarView = "calendar" | "list";

function buildCalendar(month: Date, today: Date): CalendarCell[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const mondayOffset = (first.getDay() + 6) % 7;
  const start = new Date(first);
  start.setDate(first.getDate() - mondayOffset);
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return {
      date,
      inMonth: date.getMonth() === month.getMonth(),
      today: date.toDateString() === today.toDateString(),
    };
  });
}

function localDateValue(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export default function PostsPreviewPage() {
  const { t, i18n } = useTranslation("social");
  const locale = uiLocaleFromLanguage(i18n.resolvedLanguage ?? i18n.language);
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [view, setView] = useState<CalendarView>("calendar");
  const today = useMemo(() => new Date(), []);
  const cells = useMemo(() => buildCalendar(month, today), [month, today]);
  const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

  function moveMonth(delta: number) {
    setMonth((current) => new Date(current.getFullYear(), current.getMonth() + delta, 1));
  }

  return (
    <PreviewPage
      eyebrow={t("previews.posts.eyebrow")}
      title={t("previews.posts.title")}
      description={t("previews.posts.description")}
      featureIds={["F04-09"]}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ["localSchedules", "notConnected"],
          ["platformScheduled", "notConnected"],
          ["publishedVerified", "notConnected"],
        ].map(([label, value]) => <PreviewPanel key={label} className="p-3.5"><SectionLabel>{t(`previews.posts.${label}`)}</SectionLabel><p className="mt-2.5 text-base font-semibold">{t(`previews.posts.${value}`)}</p></PreviewPanel>)}
      </div>
      <PreviewPanel className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground"><CalendarDays size={18} aria-hidden="true" /></div>
            <div><SectionLabel>{t("previews.posts.scheduleOverview")}</SectionLabel><h2 className="mt-1 text-base font-semibold">{formatDate(month, locale, { month: "long", year: "numeric" })}</h2></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1 rounded-lg border p-1" aria-label={t("previews.posts.displayMode")}>
              <Button type="button" size="sm" variant={view === "calendar" ? "secondary" : "ghost"} aria-pressed={view === "calendar"} onClick={() => setView("calendar")}><CalendarDays aria-hidden="true" /> {t("previews.posts.calendar")}</Button>
              <Button type="button" size="sm" variant={view === "list" ? "secondary" : "ghost"} aria-pressed={view === "list"} onClick={() => setView("list")}><List aria-hidden="true" /> {t("previews.posts.list")}</Button>
            </div>
            <Button disabled><Plus aria-hidden="true" /> {t("previews.posts.schedulePost")}</Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label={t("previews.posts.previousMonth")} onClick={() => moveMonth(-1)}><ChevronLeft aria-hidden="true" /></Button>
            <Button variant="outline" size="icon" aria-label={t("previews.posts.nextMonth")} onClick={() => moveMonth(1)}><ChevronRight aria-hidden="true" /></Button>
            <Button variant="ghost" onClick={() => setMonth(new Date(today.getFullYear(), today.getMonth(), 1))}>{t("previews.posts.today")}</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Badge variant="outline">{t("previews.posts.localSchedule")}</Badge><Badge variant="outline">{t("previews.posts.platformConfirmed")}</Badge><span>{t("previews.posts.timezoneUnavailable")}</span></div>
        </div>
        {view === "calendar" ? (
          <div className="overflow-x-auto">
            <div className="min-w-[680px]">
              <div className="grid grid-cols-7 border-b bg-muted/20">{weekdays.map((day) => <div key={day} className="px-3 py-2 text-xs font-medium text-muted-foreground">{t(`previews.posts.weekdays.${day}`)}</div>)}</div>
              <div className="grid grid-cols-7">
                {cells.map(({ date, inMonth, today: isToday }) => (
                  <div key={localDateValue(date)} className={`min-h-20 border-b border-r p-2 last:border-r-0 ${inMonth ? "bg-background" : "bg-muted/15"}`}>
                    <time dateTime={localDateValue(date)} aria-label={formatDate(date, locale)} className={`inline-flex size-7 items-center justify-center rounded-full text-xs ${isToday ? "bg-primary text-primary-foreground" : inMonth ? "text-foreground" : "text-muted-foreground/60"}`}>{date.getDate()}</time>
                    {isToday && <p className="mt-2 text-[11px] font-medium text-primary">{t("previews.posts.today")}</p>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <UnavailableMessage title={t("previews.posts.noRecordsTitle")} description={t("previews.posts.noRecordsDescription")} />
        )}
        <div className="border-t px-4 py-3 text-xs leading-5 text-muted-foreground">{t("previews.posts.noRecordsDisclosure")}</div>
      </PreviewPanel>
    </PreviewPage>
  );
}
