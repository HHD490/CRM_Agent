import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AppNavigation } from "./layout";

describe("application shell", () => {
  it("keeps Task 11 destinations visible but non-navigable until their pages exist", () => {
    render(<AppNavigation />);

    expect(screen.getByRole("link", { name: "商机工作台" })).toHaveAttribute(
      "href",
      "/sessions/new",
    );
    for (const label of ["商机库", "模拟 CRM 同步"]) {
      expect(screen.queryByRole("link", { name: label })).not.toBeInTheDocument();
      expect(screen.getByText(label)).toHaveAttribute("aria-disabled", "true");
      expect(screen.getByText(label)).toHaveAccessibleDescription(/Task 11|暂不可用/);
    }
  });
});
