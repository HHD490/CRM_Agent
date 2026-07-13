import { expect, test } from "@playwright/test";

import {
  BROWSER_WEBSOCKET_ORIGIN,
  isAllowedBrowserHttpUrl,
} from "./network-policy";

test("replay demo completes without external APIs", async ({ page }) => {
  const blockedHttpRequests: string[] = [];
  const blockedWebSockets: string[] = [];
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    const protocol = new URL(url).protocol;
    if (
      (protocol === "http:" || protocol === "https:") &&
      !isAllowedBrowserHttpUrl(url)
    ) {
      blockedHttpRequests.push(url);
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
  await page.exposeFunction("__reportBlockedWebSocket", (url: string) => {
    blockedWebSockets.push(url);
  });
  await page.addInitScript(({ allowedOrigin }) => {
    const NativeWebSocket = window.WebSocket;
    const report = (window as typeof window & {
      __reportBlockedWebSocket?: (url: string) => Promise<void>;
    }).__reportBlockedWebSocket;
    class E2eGuardedWebSocket extends NativeWebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        const target = new URL(String(url), window.location.href);
        if (target.origin !== allowedOrigin) {
          void report?.(target.href);
          throw new DOMException("E2E blocks external WebSockets", "SecurityError");
        }
        if (protocols === undefined) super(url);
        else super(url, protocols);
      }
    }
    Object.defineProperty(window, "WebSocket", {
      configurable: true,
      value: E2eGuardedWebSocket,
      writable: true,
    });
  }, { allowedOrigin: BROWSER_WEBSOCKET_ORIGIN });

  await page.goto("/");

  expect(await page.evaluate(async () => {
    try {
      await fetch("https://api.openai.invalid/e2e-browser-guard");
      return false;
    } catch {
      return true;
    }
  })).toBe(true);
  expect(await page.evaluate(() => new Promise<boolean>((resolve) => {
    let socket: WebSocket;
    try {
      socket = new WebSocket("wss://api.openai.invalid/e2e-browser-guard");
    } catch {
      resolve(true);
      return;
    }
    const timer = window.setTimeout(() => resolve(false), 2_000);
    const blocked = () => {
      window.clearTimeout(timer);
      resolve(true);
    };
    socket.addEventListener("close", blocked, { once: true });
    socket.addEventListener("error", blocked, { once: true });
    socket.addEventListener("open", () => {
      window.clearTimeout(timer);
      resolve(false);
    }, { once: true });
  }))).toBe(true);

  await page.getByRole("link", { name: "开始商机识别" }).click();
  await expect(page.getByLabel("选择音频文件")).toBeDisabled();
  await expect(page.getByText(/回放模式不接受普通录音/)).toBeVisible();
  const rejectedUpload = await page.request.post("/api/sessions/import", {
    multipart: {
      file: {
        name: "arbitrary.wav",
        mimeType: "audio/wav",
        buffer: Buffer.from([1]),
      },
      title: "不得伪装成回放的普通录音",
    },
  });
  expect(rejectedUpload.status()).toBe(400);
  expect(await rejectedUpload.text()).toMatch(/回放模式.*普通录音/);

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

  expect(blockedHttpRequests).toEqual([
    "https://api.openai.invalid/e2e-browser-guard",
  ]);
  expect(blockedWebSockets).toEqual([
    "wss://api.openai.invalid/e2e-browser-guard",
  ]);
});
