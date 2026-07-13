import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import Page from "./page";

describe("home page", () => {
  it("exposes the real session entry without implying external CRM writes", () => {
    render(<Page />);

    expect(
      screen.getByRole("link", { name: "开始商机识别" }),
    ).toHaveAttribute("href", "/sessions/new");
    expect(screen.getByText(/不会写入真实外部系统/)).toBeVisible();
  });
});
