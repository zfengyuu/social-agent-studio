import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import App from "./App";

describe("Social Agent Studio desktop shell", () => {
  it("identifies the app and clearly shows that integrations are not connected", () => {
    render(<App />);

    expect(
      screen.getByRole("heading", { name: "Social Agent Studio" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/social integrations are not connected/i),
    ).toBeInTheDocument();
  });
});
