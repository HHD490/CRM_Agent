import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AppNavigation } from "./layout";

describe("application shell", () => {
  it("links every delivered product destination without a Task 11 placeholder", () => {
    render(<AppNavigation />);

    expect(screen.getByRole("link", { name: "商机工作台" })).toHaveAttribute("href", "/sessions/new");
    expect(screen.getByRole("link", { name: "商机库" })).toHaveAttribute("href", "/opportunities");
    expect(screen.getByRole("link", { name: "模拟 CRM 同步" })).toHaveAttribute("href", "/sync");
    expect(screen.queryByText(/Task 11|暂不可用/)).not.toBeInTheDocument();
  });
});
