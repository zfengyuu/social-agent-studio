import { describe, expect, it } from "vitest";
import { escapeCsvCell, serializeActivityCsv, type ActivityCsvRow } from "./csv";

describe("activity CSV export", () => {
  it.each([
    ["=1+1", "'=1+1"],
    ["  =SUM(1,1)", "'  =SUM(1,1)"],
    ["+SUM(1,1)", "'+SUM(1,1)"],
    ["-1+2", "'-1+2"],
    ["@command", "'@command"],
    ["\t=1+1", "'\t=1+1"],
    ["\r=1+1", "'\r=1+1"],
    ["\n=1+1", "'\n=1+1"],
  ])("prefixes formula-capable cell %j while preserving its original characters", (input, expected) => {
    expect(escapeCsvCell(input)).toBe(`"${expected}"`);
  });

  it("quotes every field, escapes embedded quotes, and omits source URLs", () => {
    const row: ActivityCsvRow = {
      occurredAt: "2026-12-11T10:00:00.000Z",
      event: "Run finished",
      profile: "Name, with comma",
      batch: "Batch \"quoted\"",
      outcome: "unknown_result",
      errorCode: "read_failed",
      durationMs: 3000,
    };

    const csv = serializeActivityCsv([row]);

    expect(csv).toContain('"Name, with comma"');
    expect(csv).toContain('"Batch ""quoted"""');
    expect(csv.split("\r\n")).toHaveLength(3);
    expect(csv).not.toContain("sourceUrl");
    expect(csv).not.toContain("https://");
  });

  it("emits the header for an empty filtered result", () => {
    expect(serializeActivityCsv([])).toBe(
      '"Occurred at","Event","Profile","Batch","Outcome","Safe error code","Duration ms"\r\n',
    );
  });
});
