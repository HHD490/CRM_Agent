import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import Page from "./page";

describe("home page", () => {
  it("links to the three CRM opportunity workflows", () => {
    render(<Page />);

    expect(
      screen.getByRole("link", { name: "开始新会话" }),
    ).toHaveAttribute("href", "/sessions/new");
    expect(screen.getByRole("link", { name: "查看商机" })).toHaveAttribute(
      "href",
      "/opportunities",
    );
    expect(screen.getByRole("link", { name: "同步 CRM" })).toHaveAttribute(
      "href",
      "/sync",
    );
  });
});
