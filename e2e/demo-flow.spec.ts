import { expect, test } from "@playwright/test";

test("replay demo completes without external APIs", async ({ page }) => {
  const externalRequests: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.hostname !== "127.0.0.1"
    ) {
      externalRequests.push(request.url());
    }
  });

  await page.goto("/");
  await page.getByRole("link", { name: "开始商机识别" }).click();
  await page.getByRole("button", { name: "载入黄金演示数据集" }).click();

  await expect(page.getByText("演示回放")).toBeVisible();
  await expect(page.getByText("华东 CRM 升级项目")).toBeVisible();
  await expect(page.getByText("30 万 → 50 万", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "商机库" }).click();
  await expect(
    page.getByRole("button", { name: /边缘服务器采购/ }),
  ).toBeVisible();

  await page.getByRole("link", { name: "模拟 CRM 同步" }).click();
  await page.getByLabel("选择商机").selectOption({
    label: "华东 CRM 升级项目 · 华东制造",
  });
  await page.getByRole("button", { name: "执行模拟 CRM 同步" }).click();
  await expect(page.getByText(/^CRM-OPP-/)).toBeVisible();

  expect(externalRequests).toEqual([]);
});
