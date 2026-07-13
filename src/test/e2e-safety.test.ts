import { access, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import {
  createE2eDatabaseDirectory,
  removeE2eDatabaseDirectory,
} from "../../e2e/database-lifecycle";
import {
  BROWSER_HTTP_ORIGIN,
  BROWSER_WEBSOCKET_ORIGIN,
  isAllowedBrowserHttpUrl,
  isAllowedBrowserWebSocketUrl,
} from "../../e2e/network-policy";
import {
  assertLoopbackUrl,
  isLoopbackHostname,
} from "../../e2e/network-guard.mjs";

const guardPreload = path.resolve("e2e/network-guard.mjs");
const guardModuleUrl = pathToFileURL(guardPreload).href;

function runGuardChild(script: string, guarded = true) {
  return spawnSync(process.execPath, [
    "--import",
    guardPreload,
    "--input-type=module",
    "--eval",
    script,
  ], {
    encoding: "utf8",
    env: {
      ...process.env,
      E2E_LOOPBACK_ONLY: guarded ? "1" : undefined,
      GUARD_MODULE_URL: guardModuleUrl,
    },
    timeout: 5_000,
  });
}

const dnsSentinel = `
  lookup() {
    process.stdout.write("DNS_REACHED");
    process.exit(7);
  }
`;

function expectGuardRejection(script: string) {
  const child = runGuardChild(script);
  expect(child.error).toBeUndefined();
  expect(child.status).toBe(0);
  expect(child.stdout).toMatch(/E2E loopback guard blocked outbound target/);
  expect(child.stdout).not.toContain("DNS_REACHED");
}

describe("Task 12 E2E safety harness", () => {
  it("allows only the exact browser HTTP and WebSocket origins", () => {
    expect(BROWSER_HTTP_ORIGIN).toBe("http://127.0.0.1:3000");
    expect(BROWSER_WEBSOCKET_ORIGIN).toBe("ws://127.0.0.1:3000");
    expect(isAllowedBrowserHttpUrl("http://127.0.0.1:3000/sessions/new")).toBe(true);
    expect(isAllowedBrowserHttpUrl("http://localhost:3000/sessions/new")).toBe(false);
    expect(isAllowedBrowserHttpUrl("http://127.0.0.1:3001/sessions/new")).toBe(false);
    expect(isAllowedBrowserHttpUrl("https://127.0.0.1:3000/sessions/new")).toBe(false);
    expect(isAllowedBrowserHttpUrl("https://api.openai.com/v1/responses")).toBe(false);
    expect(isAllowedBrowserWebSocketUrl("ws://127.0.0.1:3000/_next/webpack-hmr")).toBe(true);
    expect(isAllowedBrowserWebSocketUrl("wss://127.0.0.1:3000/realtime")).toBe(false);
    expect(isAllowedBrowserWebSocketUrl("wss://api.openai.com/v1/realtime")).toBe(false);
  });

  it("installs a loopback-only Node preload without affecting normal processes", () => {
    expect(isLoopbackHostname("localhost")).toBe(true);
    expect(isLoopbackHostname("127.0.0.42")).toBe(true);
    expect(isLoopbackHostname("::1")).toBe(true);
    expect(isLoopbackHostname("api.openai.com")).toBe(false);
    expect(() => assertLoopbackUrl("http://127.0.0.1:3000/api/sessions")).not.toThrow();
    expect(() => assertLoopbackUrl("https://api.openai.com/v1/responses")).toThrow(
      /E2E loopback guard blocked outbound target/,
    );

    const guarded = runGuardChild(
      "try { await fetch('https://api.openai.com/v1/models'); } catch (error) { process.stdout.write(error.message); }",
    );
    expect(guarded.status).toBe(0);
    expect(guarded.stdout).toMatch(/E2E loopback guard blocked outbound target/);
  });

  it.each([
    [
      "named node:http request",
      `
        import { request } from "node:http";
        try {
          request({ hostname: "api.openai.invalid", port: 80, ${dnsSentinel} });
        } catch (error) {
          process.stdout.write(error.message);
        }
      `,
    ],
    [
      "named node:net connect",
      `
        import { connect } from "node:net";
        try {
          connect({ host: "api.openai.invalid", port: 443, ${dnsSentinel} });
        } catch (error) {
          process.stdout.write(error.message);
        }
      `,
    ],
    [
      "named node:tls connect",
      `
        import { connect } from "node:tls";
        try {
          connect({ host: "api.openai.invalid", port: 443, ${dnsSentinel} });
        } catch (error) {
          process.stdout.write(error.message);
        }
      `,
    ],
    [
      "raw net.Socket.connect",
      `
        import { Socket } from "node:net";
        try {
          new Socket().connect({ host: "api.openai.invalid", port: 443, ${dnsSentinel} });
        } catch (error) {
          process.stdout.write(error.message);
        }
      `,
    ],
    [
      "raw tls.TLSSocket.connect",
      `
        import { Socket } from "node:net";
        import { TLSSocket } from "node:tls";
        try {
          new TLSSocket(new Socket()).connect({ host: "api.openai.invalid", port: 443, ${dnsSentinel} });
        } catch (error) {
          process.stdout.write(error.message);
        }
      `,
    ],
    [
      "http.Agent.createConnection",
      `
        import { Agent } from "node:http";
        try {
          new Agent().createConnection({ host: "api.openai.invalid", port: 80, ${dnsSentinel} });
        } catch (error) {
          process.stdout.write(error.message);
        }
      `,
    ],
    [
      "https.Agent.createConnection",
      `
        import { Agent } from "node:https";
        try {
          new Agent().createConnection({ host: "api.openai.invalid", port: 443, ${dnsSentinel} });
        } catch (error) {
          process.stdout.write(error.message);
        }
      `,
    ],
  ])("blocks %s before DNS or network", (_name, script) => {
    expectGuardRejection(script);
  });

  it("allows loopback connections in an independent guarded process", () => {
    const child = runGuardChild(`
      import { connect } from "node:net";
      const socket = connect({ host: "127.0.0.1", port: 0 });
      const allowed = () => {
        process.stdout.write("LOOPBACK_ALLOWED");
        socket.destroy();
      };
      socket.once("connect", allowed);
      socket.once("error", (error) => {
        if (/E2E loopback guard blocked/.test(error.message)) {
          process.stderr.write(error.message);
          process.exit(8);
        }
        allowed();
      });
    `);

    expect(child.error).toBeUndefined();
    expect(child.status).toBe(0);
    expect(child.stdout).toBe("LOOPBACK_ALLOWED");
  });

  it("does not install or alter named exports when E2E_LOOPBACK_ONLY is disabled", () => {
    const child = runGuardChild(`
      import http, { request } from "node:http";
      const { isLoopbackGuardInstalled } = await import(process.env.GUARD_MODULE_URL);
      process.stdout.write(JSON.stringify({
        installed: isLoopbackGuardInstalled(),
        identityPreserved: request === http.request,
      }));
    `, false);

    expect(child.error).toBeUndefined();
    expect(child.status).toBe(0);
    expect(JSON.parse(child.stdout)).toEqual({
      installed: false,
      identityPreserved: true,
    });
  });

  it("removes the random SQLite directory including database, WAL, and SHM files", async () => {
    const directory = createE2eDatabaseDirectory();
    expect(path.basename(directory)).toMatch(/^crm-agent-e2e-/);
    const database = path.join(directory, "crm-agent.db");
    await Promise.all([
      writeFile(database, "db"),
      writeFile(`${database}-wal`, "wal"),
      writeFile(`${database}-shm`, "shm"),
    ]);

    await removeE2eDatabaseDirectory(directory);

    await expect(access(directory)).rejects.toMatchObject({ code: "ENOENT" });
  });
});
