import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import tls from "node:tls";

let loopbackGuardInstalled = false;

function normalizedHostname(hostname) {
  return String(hostname).trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

export function isLoopbackHostname(hostname) {
  const normalized = normalizedHostname(hostname);
  if (normalized === "localhost" || normalized === "::1") return true;
  if (normalized.startsWith("::ffff:127.")) return true;
  if (net.isIP(normalized) === 4) return normalized.split(".")[0] === "127";
  return false;
}

function blockedTarget(target) {
  throw new Error(`E2E loopback guard blocked outbound target: ${target}`);
}

export function assertLoopbackUrl(target) {
  const url = target instanceof URL ? target : new URL(String(target));
  if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol)) return;
  if (!isLoopbackHostname(url.hostname)) blockedTarget(url.href);
}

export function isLoopbackGuardInstalled() {
  return loopbackGuardInstalled;
}

function hostnameFromRequest(input, protocol) {
  if (input instanceof URL) return input.hostname;
  if (typeof input === "string") {
    if (input.startsWith("/")) return "localhost";
    return new URL(input).hostname;
  }
  if (!input || typeof input !== "object" || input.socketPath) return "localhost";
  const host = input.hostname ?? input.host ?? "localhost";
  try {
    return new URL(`${protocol}//${host}`).hostname;
  } catch {
    return String(host);
  }
}

function guardRequest(original, protocol) {
  return function guardedRequest(...args) {
    const hostname = hostnameFromRequest(args[0], protocol);
    if (!isLoopbackHostname(hostname)) blockedTarget(hostname);
    return Reflect.apply(original, this, args);
  };
}

function hostnameFromConnection(args) {
  const first = args[0];
  if (typeof first === "object" && first !== null) {
    if (first.path) return null;
    return first.host ?? first.hostname ?? "localhost";
  }
  if (typeof args[1] === "string") return args[1];
  return "localhost";
}

function guardConnection(original) {
  return function guardedConnection(...args) {
    const hostname = hostnameFromConnection(args);
    if (hostname !== null && !isLoopbackHostname(hostname)) blockedTarget(hostname);
    return Reflect.apply(original, this, args);
  };
}

function installLoopbackGuard() {
  if (loopbackGuardInstalled) return;
  loopbackGuardInstalled = true;

  if (typeof globalThis.fetch === "function") {
    const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, init) => {
      assertLoopbackUrl(typeof input === "string" || input instanceof URL ? input : input.url);
      return originalFetch(input, init);
    };
  }

  if (typeof globalThis.WebSocket === "function") {
    const OriginalWebSocket = globalThis.WebSocket;
    globalThis.WebSocket = class GuardedWebSocket extends OriginalWebSocket {
      constructor(url, protocols) {
        assertLoopbackUrl(url);
        super(url, protocols);
      }
    };
  }

  http.request = guardRequest(http.request, "http:");
  http.get = guardRequest(http.get, "http:");
  https.request = guardRequest(https.request, "https:");
  https.get = guardRequest(https.get, "https:");
  http.Agent.prototype.createConnection = guardConnection(
    http.Agent.prototype.createConnection,
  );
  https.Agent.prototype.createConnection = guardConnection(
    https.Agent.prototype.createConnection,
  );
  net.connect = guardConnection(net.connect);
  net.createConnection = guardConnection(net.createConnection);
  net.Socket.prototype.connect = guardConnection(net.Socket.prototype.connect);
  tls.connect = guardConnection(tls.connect);
  tls.TLSSocket.prototype.connect = guardConnection(tls.TLSSocket.prototype.connect);

  syncBuiltinESMExports();
}

if (process.env.E2E_LOOPBACK_ONLY === "1") installLoopbackGuard();
