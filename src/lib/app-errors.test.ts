import { describe, expect, it } from "vitest";
import { appErrorMessage } from "./app-errors";

describe("appErrorMessage", () => {
  it("maps stable error codes to safe actionable UI text", () => {
    expect(
      appErrorMessage({
        code: "database_unavailable",
        message: "raw database path and private detail",
        retryable: true,
      }),
    ).toBe("The local database is unavailable. Check app data access and retry.");
  });

  it("uses a safe fallback for unknown and malformed backend errors", () => {
    expect(appErrorMessage({ message: "private-key-canary" })).toBe(
      "The requested operation could not be completed.",
    );
    expect(appErrorMessage("private-key-canary", "Workspace data is unavailable.")).toBe(
      "Workspace data is unavailable.",
    );
  });
});
