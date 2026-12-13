/**
 * Content script. Runs at document_start in the top frame of every page, but
 * exits immediately unless the site belongs to one of the user's apps.
 *
 * It reports page loads and in-page URL changes (single-page sites like
 * YouTube) to the background script and performs the handoff: Safari is sent
 * to the app's URL, iOS asks "Open in <App>?", and if the page gets hidden
 * the app opened. Otherwise the prompt was cancelled.
 */
import { hostMatchesAny } from "../../shared/src/engine/domain.js";
import { STATE_KEY, STATE_MAX_AGE_MS, type ExtensionState, type NavigationType, type RouteReply, type BackgroundToContent } from "./protocol.js";

const OPEN_WAIT_MS = 10_000;
const POLL_MS = 500;

let lastUrl = location.href;
let busy = false;
/** Set before our own history.back() so returning to the previous page doesn't swap again. */
let ignoreNextChange = false;

function withoutHash(url: string): string {
  const i = url.indexOf("#");
  return i >= 0 ? url.slice(0, i) : url;
}

function loadNavigationType(): NavigationType {
  try {
    const entry = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (entry?.type === "reload") return "reload";
    if (entry?.type === "back_forward") return "history";
  } catch {
    // Older Safari: fall through.
  }
  return document.referrer ? "link" : "unknown";
}

async function loadState(): Promise<ExtensionState | null> {
  try {
    const stored = (await browser.storage.local.get(STATE_KEY))[STATE_KEY] as ExtensionState | undefined;
    if (stored && Date.now() - stored.checkedAt < STATE_MAX_AGE_MS) return stored;
    return await browser.runtime.sendMessage<ExtensionState>({ type: "state" });
  } catch {
    return null;
  }
}

function waitUntilHidden(ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    if (document.visibilityState === "hidden") {
      resolve(true);
      return;
    }
    const done = (value: boolean) => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onChange);
      window.removeEventListener("pagehide", onHide);
      resolve(value);
    };
    const onChange = () => {
      if (document.visibilityState === "hidden") done(true);
    };
    const onHide = () => done(true);
    const timer = setTimeout(() => done(false), ms);
    document.addEventListener("visibilitychange", onChange);
    window.addEventListener("pagehide", onHide);
  });
}

function afterSwap(mode: RouteReply["afterSwap"]): void {
  if (mode === "stay") return;
  const canGoBack = history.length > 1;
  if (mode === "back" || (mode === "auto" && canGoBack)) {
    if (canGoBack) {
      ignoreNextChange = true;
      history.back();
      return;
    }
  }
  if (mode === "close" || mode === "auto") void browser.runtime.sendMessage({ type: "closeTab" });
}

async function performSwap(reply: RouteReply): Promise<void> {
  if (reply.action !== "swap") return;
  const pageUrl = location.href;
  const opened = waitUntilHidden(OPEN_WAIT_MS);
  location.href = reply.destination;
  const didOpen = await opened;
  void browser.runtime.sendMessage({
    type: "outcome",
    outcome: didOpen ? "opened" : "declined",
    url: pageUrl,
    profileId: reply.profileId,
    domains: reply.profileDomains ?? [],
  });
  if (didOpen) afterSwap(reply.afterSwap);
}

async function check(url: string, fromUrl: string | null, navigationType: NavigationType): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const reply = await browser.runtime.sendMessage<RouteReply>({ type: "route", url, fromUrl, navigationType });
    if (!reply) return;
    if (reply.action === "swap") await performSwap(reply);
    else if (reply.action === "navigate") location.replace(reply.url);
  } catch {
    // The extension was reloaded or the background is unavailable. Leave the page alone.
  } finally {
    busy = false;
  }
}

function onUrlMaybeChanged(): void {
  const now = location.href;
  if (now === lastUrl) return;
  const previous = lastUrl;
  lastUrl = now;
  if (ignoreNextChange) {
    ignoreNextChange = false;
    return;
  }
  if (document.visibilityState !== "visible") return;
  if (withoutHash(now) === withoutHash(previous)) return;
  void check(now, previous, "inPage");
}

function watchInPageNavigation(): void {
  // Back/forward inside a single-page site never triggers a swap.
  window.addEventListener("popstate", () => {
    lastUrl = location.href;
    ignoreNextChange = false;
  });
  setInterval(onUrlMaybeChanged, POLL_MS);
}

browser.runtime.onMessage.addListener((message: BackgroundToContent) => {
  if (message?.type === "performSwap") void performSwap(message.reply);
  return false;
});

async function main(): Promise<void> {
  if (window.top !== window) return;
  if (!/^https?:$/.test(location.protocol)) return;
  const state = await loadState();
  if (!state || !state.enabled) return;
  if (!hostMatchesAny(location.hostname, state.domains)) return;
  watchInPageNavigation();
  await check(location.href, document.referrer || null, loadNavigationType());
}

void main();
