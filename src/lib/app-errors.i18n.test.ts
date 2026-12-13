import { describe, expect, it } from "vitest";
import { appErrorKey, SAFE_ERROR_MESSAGES } from "@/lib/app-errors";
import { enResources } from "@/i18n/locales/en";
import { viResources } from "@/i18n/locales/vi";

describe("localized safe application errors", () => {
  it("has a non-empty localized message for every safe backend error code", () => {
    const english = (enResources.errors as Record<string, unknown>).backend as Record<string, string>;
    const vietnamese = (viResources.errors as Record<string, unknown>).backend as Record<string, string>;
    for (const code of Object.keys(SAFE_ERROR_MESSAGES)) {
      expect(english[code], `English message for ${code}`).toBeTruthy();
      expect(vietnamese[code], `Vietnamese message for ${code}`).toBeTruthy();
    }
  });

  it("maps stable known codes to translation keys and ignores raw error messages", () => {
    expect(appErrorKey({ code: "database_unavailable", message: "private path/cookie" })).toBe("backend.database_unavailable");
    expect(appErrorKey({ code: "not_a_real_code", message: "private provider response" })).toBe("operationFailed");
    expect(appErrorKey({ message: "private provider response" }, "workspaceUnavailable")).toBe("workspaceUnavailable");
    expect(appErrorKey({ code: { nested: "unexpected" } })).toBe("operationFailed");
  });
});
