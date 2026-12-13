import { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, List, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PreviewPage, PreviewPanel, SectionLabel, UnavailableMessage } from "./PreviewChrome";

type CalendarCell = { date: Date; inMonth: boolean; today: boolean };

function monthLabel(date: Date): string {
  return date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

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

export default function PostsPreviewPage() {
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [view, setView] = useState<"Calendar" | "List">("Calendar");
  const today = useMemo(() => new Date(), []);
  const cells = useMemo(() => buildCalendar(month, today), [month, today]);

  function moveMonth(delta: number) {
    setMonth((current) => new Date(current.getFullYear(), current.getMonth() + delta, 1));
  }

  return (
    <PreviewPage
      eyebrow="Social · F04-09"
      title="Publishing calendar"
      description="Keep local schedules, moderation, and verified publication outcomes easy to distinguish."
      featureIds={["F04-09"]}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ["Local schedules", "Not connected"],
          ["Platform scheduled", "Not connected"],
          ["Published & verified", "Not connected"],
        ].map(([label, value]) => <PreviewPanel key={label} className="p-4"><SectionLabel>{label}</SectionLabel><p className="mt-3 text-lg font-semibold">{value}</p></PreviewPanel>)}
      </div>
      <PreviewPanel className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b p-4 lg:px-5">
          <div className="flex items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary"><CalendarDays size={18} aria-hidden="true" /></div>
            <div><SectionLabel>Schedule overview</SectionLabel><h2 className="mt-1 text-lg font-semibold">{monthLabel(month)}</h2></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1 rounded-lg border p-1" aria-label="Calendar display mode">
              <Button type="button" size="sm" variant={view === "Calendar" ? "secondary" : "ghost"} aria-pressed={view === "Calendar"} onClick={() => setView("Calendar")}><CalendarDays aria-hidden="true" /> Calendar</Button>
              <Button type="button" size="sm" variant={view === "List" ? "secondary" : "ghost"} aria-pressed={view === "List"} onClick={() => setView("List")}><List aria-hidden="true" /> List</Button>
            </div>
            <Button disabled><Plus aria-hidden="true" /> Schedule post</Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 lg:px-5">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon" aria-label="Previous month" onClick={() => moveMonth(-1)}><ChevronLeft aria-hidden="true" /></Button>
            <Button variant="outline" size="icon" aria-label="Next month" onClick={() => moveMonth(1)}><ChevronRight aria-hidden="true" /></Button>
            <Button variant="ghost" onClick={() => setMonth(new Date(today.getFullYear(), today.getMonth(), 1))}>Today</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Badge variant="outline">Local schedule</Badge><Badge variant="outline">Platform confirmed</Badge><span>Workspace timezone: unavailable</span></div>
        </div>
        {view === "Calendar" ? (
          <div className="overflow-x-auto">
            <div className="min-w-[680px]">
              <div className="grid grid-cols-7 border-b bg-muted/20">{["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map((day) => <div key={day} className="px-3 py-2 text-xs font-medium text-muted-foreground">{day}</div>)}</div>
              <div className="grid grid-cols-7">
                {cells.map(({ date, inMonth, today: isToday }) => (
                  <div key={date.toISOString()} className={`min-h-24 border-b border-r p-2 last:border-r-0 ${inMonth ? "bg-background" : "bg-muted/15"}`}>
                    <span className={`inline-flex size-7 items-center justify-center rounded-full text-xs ${isToday ? "bg-primary text-primary-foreground" : inMonth ? "text-foreground" : "text-muted-foreground/60"}`} aria-label={date.toLocaleDateString()}>{date.getDate()}</span>
                    {isToday && <p className="mt-2 text-[11px] font-medium text-primary">Today</p>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <UnavailableMessage title="No publication records loaded" description="Schedules, platform confirmations, errors, and run evidence will appear in this list once connected." />
        )}
        <div className="border-t px-5 py-4 text-xs leading-5 text-muted-foreground">No post records are loaded. Local schedules require the app and worker to be running; a calendar date does not mean a post was published.</div>
      </PreviewPanel>
    </PreviewPage>
  );
}
