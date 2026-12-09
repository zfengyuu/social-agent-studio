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

  it("maps social account errors without exposing account identifiers", () => {
    expect(
      appErrorMessage({
        code: "invalid_social_account_reference",
        message: "private account ID",
      }),
    ).toBe("The requested social account reference is invalid.");
    expect(
      appErrorMessage({
        code: "invalid_social_platform",
        message: "raw platform value",
      }),
    ).toBe("Platform must be a valid lowercase identifier.");
    expect(
      appErrorMessage({
        code: "invalid_social_account_name",
        message: "private account name",
      }),
    ).toBe("Account name must be between 1 and 160 characters.");
    expect(
      appErrorMessage({
        code: "social_account_not_found",
        message: "private workspace details",
      }),
    ).toBe("The requested social account is no longer available.");
    expect(
      appErrorMessage({
        code: "duplicate_social_account",
        message: "private account identifier",
      }),
    ).toBe("That account is already saved for this profile.");
    expect(
      appErrorMessage({
        code: "social_account_not_action_ready",
        message: "private authentication details",
      }),
    ).toBe("Confirm this account manually before using it for an action.");
    expect(
      appErrorMessage({
        code: "social_account_data_unavailable",
        message: "private database path",
      }),
    ).toBe("Social account data is unavailable.");
  });
});
