/**
 * Background script (non-persistent on iOS).
 *
 * - Keeps a small cache of the configuration summary (version, domains, settings)
 *   that it gets from the native handler, which reads the App Group file.
 * - Asks the native handler to route URLs. Matching and conversion run natively
 *   in JavaScriptCore so converters are sandboxed with a time limit.
 * - Owns per-tab state: declined prompts, fallback bypass and the loop guard.
 */
import { hostMatchesAny } from "../../shared/src/engine/domain.js";
import {
  PAUSED_KEY,
  STATE_KEY,
  STATE_MAX_AGE_MS,
  type ContentMessage,
  type Decision,
  type ExtensionState,
  type PopupInfo,
  type PopupMessage,
  type RouteReply,
} from "./protocol.js";

// Safari ignores the application identifier on iOS and always talks to the containing app's extension handler.
const NATIVE_APP = "com.linkrouter.app";

interface TabState {
  declined?: { profileId: string; domains: string[] };
  bypassUrl?: string;
  recent: Array<{ destination: string; at: number }>;
}

const tabStore = browser.storage.session ?? browser.storage.local;
const memoryTabs = new Map<number, TabState>();

async function getTab(tabId: number): Promise<TabState> {
  const cached = memoryTabs.get(tabId);
  if (cached) return cached;
  const key = `lr_tab_${tabId}`;
  const stored = (await tabStore.get(key))[key] as TabState | undefined;
  const state = stored ?? { recent: [] };
  memoryTabs.set(tabId, state);
  return state;
}

async function saveTab(tabId: number, state: TabState): Promise<void> {
  memoryTabs.set(tabId, state);
  await tabStore.set({ [`lr_tab_${tabId}`]: state });
}

browser.tabs.onRemoved.addListener((tabId) => {
  memoryTabs.delete(tabId);
  void tabStore.remove(`lr_tab_${tabId}`);
});

// ---------------------------------------------------------------------------
// Configuration state
// ---------------------------------------------------------------------------

let inflightState: Promise<ExtensionState> | null = null;

async function cachedState(): Promise<ExtensionState | null> {
  return ((await browser.storage.local.get(STATE_KEY))[STATE_KEY] as ExtensionState | undefined) ?? null;
}

async function refreshState(): Promise<ExtensionState> {
  if (inflightState) return inflightState;
  inflightState = (async () => {
    const previous = await cachedState();
    try {
      const reply = await browser.runtime.sendNativeMessage<Partial<ExtensionState> & { error?: string }>(NATIVE_APP, { type: "state" });
      const state: ExtensionState = {
        version: typeof reply?.version === "number" ? reply.version : 0,
        enabled: reply?.enabled !== false,
        domains: Array.isArray(reply?.domains) ? reply.domains : [],
        afterSwap: reply?.afterSwap ?? "auto",
        respectDecline: reply?.respectDecline !== false,
        checkedAt: Date.now(),
        ...(reply?.error ? { error: reply.error } : {}),
      };
      await browser.storage.local.set({ [STATE_KEY]: state });
      return state;
    } catch (error) {
      const fallback: ExtensionState = previous
        ? { ...previous, checkedAt: Date.now() }
        : { version: 0, enabled: false, domains: [], afterSwap: "auto", respectDecline: true, checkedAt: Date.now(), error: String(error) };
      await browser.storage.local.set({ [STATE_KEY]: fallback });
      return fallback;
    } finally {
      inflightState = null;
    }
  })();
  return inflightState;
}

async function currentState(forceRefresh = false): Promise<ExtensionState> {
  const state = await cachedState();
  if (!forceRefresh && state && Date.now() - state.checkedAt < STATE_MAX_AGE_MS) return state;
  return refreshState();
}

async function pausedHosts(): Promise<string[]> {
  const value = (await browser.storage.local.get(PAUSED_KEY))[PAUSED_KEY];
  return Array.isArray(value) ? (value as string[]) : [];
}

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(url);
  return m?.[1]?.toLowerCase() ?? null;
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

const LOOP_WINDOW_MS = 15_000;
const LOOP_LIMIT = 3;

async function routeForTab(
  tabId: number | undefined,
  message: { url: string; fromUrl: string | null; navigationType: string },
  force: boolean,
): Promise<RouteReply> {
  const state = await currentState();
  const none = (reason: string, detail?: string): RouteReply => ({ action: "none", reason, afterSwap: state.afterSwap, ...(detail ? { detail } : {}) });
  if (!state.enabled && !force) return none("disabled");

  const host = hostOf(message.url);
  if (!host) return none("invalid-url");
  if (!force && (await pausedHosts()).includes(host)) return none("paused");

  const tab = tabId !== undefined ? await getTab(tabId) : { recent: [] };

  // Fallback bypass: a fallback sent us here, so let this one load.
  if (!force && tab.bypassUrl && tab.bypassUrl === message.url) {
    delete tab.bypassUrl;
    if (tabId !== undefined) await saveTab(tabId, tab);
    return none("bypass");
  }

  // A declined prompt holds while you stay on that app's site.
  if (tab.declined && !force) {
    const fromHost = hostOf(message.fromUrl);
    const stillThere = fromHost !== null && hostMatchesAny(fromHost, tab.declined.domains) && hostMatchesAny(host, tab.declined.domains);
    if (stillThere) return none("declined");
    delete tab.declined;
    if (tabId !== undefined) await saveTab(tabId, tab);
  }

  let decision: Decision & { configVersion?: number };
  try {
    decision = await browser.runtime.sendNativeMessage(NATIVE_APP, {
      type: "route",
      url: message.url,
      fromUrl: message.fromUrl,
      navigationType: message.navigationType,
      force,
    });
  } catch (error) {
    return none("native-error", String(error));
  }
  if (!decision || typeof decision !== "object" || !("action" in decision)) return none("native-error", "No reply");
  if (typeof decision.configVersion === "number" && decision.configVersion !== state.version) void refreshState();

  if (decision.action === "swap") {
    const now = Date.now();
    tab.recent = (tab.recent ?? []).filter((r) => now - r.at < LOOP_WINDOW_MS);
    const repeats = tab.recent.filter((r) => r.destination === decision.destination).length;
    if (!force && repeats >= LOOP_LIMIT) return none("loop", "The same link was sent to the app several times in a row");
    tab.recent.push({ destination: decision.destination, at: now });
    if (tabId !== undefined) await saveTab(tabId, tab);
  } else if (decision.action === "navigate") {
    tab.bypassUrl = decision.url;
    if (tabId !== undefined) await saveTab(tabId, tab);
  }
  return { ...decision, afterSwap: state.afterSwap };
}

async function handleContent(message: ContentMessage, sender: browser.runtime.MessageSender): Promise<unknown> {
  const tabId = sender.tab?.id;
  switch (message.type) {
    case "state": {
      const state = await currentState(message.refresh === true);
      const paused = await pausedHosts();
      return { ...state, paused };
    }
    case "route":
      return routeForTab(tabId, message, false);
    case "outcome": {
      if (tabId === undefined) return null;
      const state = await currentState();
      if (message.outcome === "declined" && state.respectDecline && message.domains && message.domains.length > 0) {
        const tab = await getTab(tabId);
        tab.declined = { profileId: message.profileId, domains: message.domains };
        await saveTab(tabId, tab);
      }
      return null;
    }
    case "closeTab":
      if (tabId !== undefined) await browser.tabs.remove(tabId).catch(() => undefined);
      return null;
  }
}

async function activeTab(): Promise<browser.tabs.Tab | undefined> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function handlePopup(message: PopupMessage): Promise<unknown> {
  switch (message.type) {
    case "popup": {
      const state = await currentState(true);
      const tab = await activeTab();
      const url = tab?.url ?? null;
      const host = hostOf(url);
      const info: PopupInfo = {
        url,
        host,
        enabled: state.enabled,
        handled: host !== null && hostMatchesAny(host, state.domains),
        paused: host !== null && (await pausedHosts()).includes(host),
        decision: null,
        ...(state.error ? { error: state.error } : {}),
      };
      if (info.handled && url) {
        try {
          info.decision = await browser.runtime.sendNativeMessage<Decision>(NATIVE_APP, { type: "describe", url });
        } catch (error) {
          info.error = String(error);
        }
      }
      return info;
    }
    case "openInApp": {
      const tab = await activeTab();
      if (!tab?.id || !tab.url) return { ok: false, error: "No page is open" };
      const reply = await routeForTab(tab.id, { url: tab.url, fromUrl: null, navigationType: "unknown" }, true);
      if (reply.action === "none") return { ok: false, error: reply.detail ?? "This page can't be opened in an app" };
      await browser.tabs.sendMessage(tab.id, { type: "performSwap", reply }).catch(() => undefined);
      return { ok: true };
    }
    case "setPaused": {
      const hosts = new Set(await pausedHosts());
      if (message.paused) hosts.add(message.host);
      else hosts.delete(message.host);
      await browser.storage.local.set({ [PAUSED_KEY]: [...hosts] });
      return { ok: true };
    }
  }
}

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const isPopup = message && typeof message === "object" && ["popup", "openInApp", "setPaused"].includes(message.type);
  const work = isPopup ? handlePopup(message as PopupMessage) : handleContent(message as ContentMessage, sender);
  work.then(
    (value) => sendResponse(value),
    (error) => sendResponse({ action: "none", reason: "error", detail: String(error) }),
  );
  return true;
});

browser.runtime.onStartup.addListener(() => void refreshState());
browser.runtime.onInstalled.addListener(() => void refreshState());
