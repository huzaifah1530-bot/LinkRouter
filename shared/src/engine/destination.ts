/**
 * Destination URL checks. Every URL the engine hands to iOS goes through here,
 * whether it came from a template or a converter.
 */
import { tryParseURL } from "../url/parse.js";

export const MAX_DESTINATION_LENGTH = 4096;

/**
 * Schemes that can never be a destination, whatever a profile declares.
 * They run code, read local data or install software.
 */
export const BLOCKED_SCHEMES: readonly string[] = [
  "javascript",
  "vbscript",
  "data",
  "file",
  "blob",
  "about",
  "filesystem",
  "view-source",
  "itms-services",
  "safari-web-extension",
  "webkit-extension",
];

/** Web schemes aren't valid app destinations: Universal Links don't fire from redirects. */
export const WEB_SCHEMES: readonly string[] = ["http", "https"];

export type DestinationCheck =
  | { ok: true; url: string; scheme: string }
  | { ok: false; error: string };

// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u001F\u007F\s<>"`\\]/;

export function isBlockedScheme(scheme: string): boolean {
  return BLOCKED_SCHEMES.includes(scheme.toLowerCase());
}

/** Validates a converter or template result against the schemes a profile declares. */
export function checkAppDestination(value: unknown, allowedSchemes: readonly string[]): DestinationCheck {
  if (typeof value !== "string") return { ok: false, error: "Converter did not return a URL string" };
  const url = value.trim();
  if (url.length === 0) return { ok: false, error: "Destination is empty" };
  if (url.length > MAX_DESTINATION_LENGTH) return { ok: false, error: "Destination is too long" };
  if (UNSAFE_CHARS.test(url)) return { ok: false, error: "Destination contains spaces or unsafe characters. Encode them with the |encode filter" };
  const parsed = tryParseURL(url);
  if (!parsed) return { ok: false, error: "Destination is not a valid URL" };
  const scheme = parsed.scheme;
  if (isBlockedScheme(scheme)) return { ok: false, error: `"${scheme}:" destinations are never allowed` };
  if (WEB_SCHEMES.includes(scheme)) return { ok: false, error: "Web URLs can't be app destinations. Use the app's URL scheme" };
  const allowed = allowedSchemes.map((s) => s.toLowerCase());
  if (!allowed.includes(scheme)) return { ok: false, error: `"${scheme}:" isn't one of this app's schemes (${allowed.join(", ")})` };
  return { ok: true, url, scheme };
}

/** Validates a fallback URL. Fallbacks may only go to web pages. */
export function checkWebDestination(value: unknown): DestinationCheck {
  if (typeof value !== "string") return { ok: false, error: "Fallback URL is not a string" };
  const url = value.trim();
  if (url.length === 0 || url.length > MAX_DESTINATION_LENGTH) return { ok: false, error: "Fallback URL is empty or too long" };
  if (UNSAFE_CHARS.test(url)) return { ok: false, error: "Fallback URL contains unsafe characters" };
  const parsed = tryParseURL(url);
  if (!parsed || !WEB_SCHEMES.includes(parsed.scheme)) return { ok: false, error: "Fallback URLs must be http or https" };
  return { ok: true, url, scheme: parsed.scheme };
}
