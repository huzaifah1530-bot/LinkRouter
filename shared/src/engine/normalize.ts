import { hostOf, parseQuery, parseQueryRaw, parseURL, safeDecode, type ParsedURL } from "../url/parse.js";

export { AUTOMATIC_SUBDOMAINS, hostMatchesAny, hostMatchesDomain, normalizeDomainInput } from "./domain.js";

/** A navigation URL prepared for matching. */
export interface NormalizedURL {
  /** The URL exactly as Safari reported it. */
  original: string;
  parsed: ParsedURL;
  /** Lowercase host name. */
  host: string;
  /** Path with a trailing slash removed (except for "/"). */
  path: string;
  /** scheme://host/path?query without the fragment. */
  href: string;
  /** Same as href but with http normalised to https, used for wildcard/regex/exact matching. */
  matchHref: string;
  /** Decoded query pairs. */
  query: Array<[string, string]>;
  /** Query pairs with values still percent-encoded. */
  queryRaw: Array<[string, string]>;
}

export function isWebScheme(scheme: string): boolean {
  return scheme === "http" || scheme === "https";
}

export function normalizeNavigationURL(input: string): NormalizedURL {
  const parsed = parseURL(input);
  const path = parsed.pathname.length > 1 && parsed.pathname.endsWith("/") ? parsed.pathname.replace(/\/+$/, "") || "/" : parsed.pathname || "/";
  const base = `${parsed.scheme}://${hostOf(parsed)}${parsed.pathname}${parsed.search}`;
  const matchBase = `${isWebScheme(parsed.scheme) ? "https" : parsed.scheme}://${hostOf(parsed)}${parsed.pathname}${parsed.search}`;
  return {
    original: input,
    parsed,
    host: parsed.hostname,
    path,
    href: base,
    matchHref: matchBase,
    query: parseQuery(parsed.search),
    queryRaw: parseQueryRaw(parsed.search),
  };
}

export function decodedPath(url: NormalizedURL): string {
  return safeDecode(url.path);
}

/** Two URLs are "the same page" when they only differ by fragment or trailing slash. */
export function samePage(a: NormalizedURL, b: NormalizedURL): boolean {
  return a.host === b.host && a.path === b.path && a.parsed.search === b.parsed.search && a.parsed.port === b.parsed.port;
}
