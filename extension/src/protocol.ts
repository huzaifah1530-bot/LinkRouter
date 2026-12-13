// Messages between the content script, background script, popup and the native handler.

export type AfterSwap = "auto" | "back" | "close" | "stay";
export type NavigationType = "link" | "typed" | "redirect" | "reload" | "history" | "inPage" | "unknown";

export interface ExtensionState {
  version: number;
  enabled: boolean;
  domains: string[];
  afterSwap: AfterSwap;
  respectDecline: boolean;
  checkedAt: number;
  /** Set when the native side couldn't read the App Group configuration. */
  error?: string;
}

export interface SwapRef {
  profileId: string;
  profileName: string;
  swapId: string;
  swapName: string;
  scheme: string;
}

export type Decision =
  | ({ action: "swap"; destination: string } & SwapRef)
  | ({ action: "navigate"; url: string } & SwapRef)
  | { action: "none"; reason: string; detail?: string; match?: SwapRef };

export type RouteReply = Decision & { afterSwap: AfterSwap; configVersion?: number; profileDomains?: string[] };

export type ContentMessage =
  | { type: "state"; refresh?: boolean }
  | { type: "route"; url: string; fromUrl: string | null; navigationType: NavigationType }
  | { type: "outcome"; outcome: "opened" | "declined"; url: string; profileId: string; domains?: string[] }
  | { type: "closeTab" };

export type PopupMessage =
  | { type: "popup" }
  | { type: "openInApp" }
  | { type: "setPaused"; host: string; paused: boolean };

export type BackgroundToContent = { type: "performSwap"; reply: RouteReply };

export interface PopupInfo {
  url: string | null;
  host: string | null;
  enabled: boolean;
  handled: boolean;
  paused: boolean;
  decision: Decision | null;
  error?: string;
}

export const STATE_KEY = "lr_state";
export const PAUSED_KEY = "lr_paused";
/** How long the cached domain list is trusted before asking the native side again. */
export const STATE_MAX_AGE_MS = 30_000;
