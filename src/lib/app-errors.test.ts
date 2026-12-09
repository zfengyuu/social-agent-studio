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
    ).toBe(
      "The local database is unavailable. Check app data access and retry.",
    );
  });

  it("uses a safe fallback for unknown and malformed backend errors", () => {
    expect(appErrorMessage({ message: "private-key-canary" })).toBe(
      "The requested operation could not be completed.",
    );
    expect(
      appErrorMessage("private-key-canary", "Workspace data is unavailable."),
    ).toBe("Workspace data is unavailable.");
  });

  it("maps browser lifecycle errors without returning backend details", () => {
    expect(
      appErrorMessage({
        code: "browser_launch_failed",
        message: "private /Users/name/browser-profile/cookie data",
      }),
    ).toBe("The browser could not launch. Check the local app and try again.");
    expect(
      appErrorMessage({
        code: "browser_state_unconfirmed",
        message: "raw timeout detail",
      }),
    ).toBe(
      "Browser state could not be confirmed. Check its window and refresh status.",
    );
  });

  it("maps folder and tag errors without returning backend details", () => {
    expect(
      appErrorMessage({
        code: "duplicate_folder_name",
        message: "private database path",
      }),
    ).toBe("A folder with that name already exists in this workspace.");
    expect(
      appErrorMessage({
        code: "invalid_profile_organization_reference",
        message: "foreign workspace IDs",
      }),
    ).toBe("A folder or tag reference is invalid.");
  });
});
