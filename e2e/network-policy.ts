export const BROWSER_HTTP_ORIGIN = "http://127.0.0.1:3000";
export const BROWSER_WEBSOCKET_ORIGIN = "ws://127.0.0.1:3000";

function hasExactOrigin(url: string, expectedOrigin: string): boolean {
  try {
    return new URL(url).origin === expectedOrigin;
  } catch {
    return false;
  }
}

export function isAllowedBrowserHttpUrl(url: string): boolean {
  return hasExactOrigin(url, BROWSER_HTTP_ORIGIN);
}

export function isAllowedBrowserWebSocketUrl(url: string): boolean {
  return hasExactOrigin(url, BROWSER_WEBSOCKET_ORIGIN);
}
