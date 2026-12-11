export type ActivityCsvRow = {
  occurredAt: string;
  event: string;
  profile: string;
  batch: string;
  outcome: string;
  errorCode: string | null;
  durationMs: number | null;
};

export function escapeCsvCell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  let firstNonSpace = 0;
  while (text[firstNonSpace] === " ") firstNonSpace += 1;
  if (firstNonSpace < text.length && /[=+\-@\t\r\n]/u.test(text[firstNonSpace] ?? "")) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/gu, '""')}"`;
}

export function serializeActivityCsv(rows: readonly ActivityCsvRow[]): string {
  const header = [
    "Occurred at",
    "Event",
    "Profile",
    "Batch",
    "Outcome",
    "Safe error code",
    "Duration ms",
  ];
  const lines = [header.map(escapeCsvCell).join(",")];
  for (const row of rows) {
    lines.push([
      row.occurredAt,
      row.event,
      row.profile,
      row.batch,
      row.outcome,
      row.errorCode,
      row.durationMs,
    ].map(escapeCsvCell).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}
