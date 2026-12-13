/**
 * A small, dependency-free URL parser.
 *
 * The routing engine runs in three places: Node (backend), Safari (extension)
 * and JavaScriptCore (iOS app + extension native handler). JavaScriptCore has
 * no `URL` class, so the engine uses this parser everywhere to guarantee the
 * same result on every platform.
 *
 * It deliberately keeps percent-encoding as-is (no re-encoding) so captured
 * values can be inserted into destination URLs without being mangled.
 */

export interface ParsedURL {
  /** Lowercase scheme without the colon, e.g. "https" or "spotify". */
  scheme: string;
  /** True when the URL has a `//authority` part. */
  hasAuthority: boolean;
  username: string;
  password: string;
  /** Lowercase host name without port. Empty for opaque URLs. */
  hostname: string;
  /** Port as a string, empty when absent or default for the scheme. */
  port: string;
  /** Path. For hierarchical URLs it always starts with "/" (or is "" for non-special schemes). */
  pathname: string;
  /** Query including the leading "?", or "". */
  search: string;
  /** Fragment including the leading "#", or "". */
  hash: string;
}

const SCHEME_RE = /^([A-Za-z][A-Za-z0-9+.-]*):/;
const SPECIAL_PORTS: Record<string, string> = {
  http: "80",
  https: "443",
  ws: "80",
  wss: "443",
  ftp: "21",
};

export function isSpecialScheme(scheme: string): boolean {
  return Object.prototype.hasOwnProperty.call(SPECIAL_PORTS, scheme);
}

/**
 * Characters that are never valid anywhere in a URL we accept. Browsers leave
 * some unusual characters (`|`, `^`, `{`) unescaped in queries, so only
 * control characters and whitespace are rejected here. Destination URLs get a
 * stricter check in engine/destination.ts.
 */
// eslint-disable-next-line no-control-regex
const FORBIDDEN_CHARS = /[\u0000-\u001F\u007F\s]/;

export class URLParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "URLParseError";
  }
}

/**
 * Parses an absolute URL. Throws URLParseError for anything that is not an
 * absolute URL with a valid scheme.
 */
export function parseURL(input: string): ParsedURL {
  if (typeof input !== "string") throw new URLParseError("URL must be a string");
  const raw = input.trim();
  if (raw.length === 0) throw new URLParseError("URL is empty");
  if (raw.length > 8192) throw new URLParseError("URL is too long");

  const schemeMatch = SCHEME_RE.exec(raw);
  if (!schemeMatch || !schemeMatch[1]) throw new URLParseError("URL has no scheme");
  const scheme = schemeMatch[1].toLowerCase();
  let rest = raw.slice(schemeMatch[0].length);

  // Fragment and query split from the end-independent positions.
  let hash = "";
  const hashIndex = rest.indexOf("#");
  if (hashIndex >= 0) {
    hash = rest.slice(hashIndex);
    rest = rest.slice(0, hashIndex);
  }
  let search = "";
  const queryIndex = rest.indexOf("?");
  if (queryIndex >= 0) {
    search = rest.slice(queryIndex);
    rest = rest.slice(0, queryIndex);
  }
  if (search === "?") search = "";
  if (hash === "#") hash = "";

  let hasAuthority = false;
  let username = "";
  let password = "";
  let hostname = "";
  let port = "";
  let pathname = rest;

  const special = isSpecialScheme(scheme);
  if (rest.startsWith("//") || (special && rest.startsWith("\\\\"))) {
    hasAuthority = true;
    const afterSlashes = rest.slice(2);
    const pathStart = afterSlashes.indexOf("/");
    const authority = pathStart >= 0 ? afterSlashes.slice(0, pathStart) : afterSlashes;
    pathname = pathStart >= 0 ? afterSlashes.slice(pathStart) : "";

    let hostPort = authority;
    const at = authority.lastIndexOf("@");
    if (at >= 0) {
      const userinfo = authority.slice(0, at);
      hostPort = authority.slice(at + 1);
      const colon = userinfo.indexOf(":");
      username = colon >= 0 ? userinfo.slice(0, colon) : userinfo;
      password = colon >= 0 ? userinfo.slice(colon + 1) : "";
    }

    if (hostPort.startsWith("[")) {
      const close = hostPort.indexOf("]");
      if (close < 0) throw new URLParseError("Invalid IPv6 host");
      hostname = hostPort.slice(0, close + 1).toLowerCase();
      const after = hostPort.slice(close + 1);
      if (after.startsWith(":")) port = after.slice(1);
      else if (after.length > 0) throw new URLParseError("Invalid host");
    } else {
      const colon = hostPort.lastIndexOf(":");
      if (colon >= 0) {
        hostname = hostPort.slice(0, colon).toLowerCase();
        port = hostPort.slice(colon + 1);
      } else {
        hostname = hostPort.toLowerCase();
      }
    }
    if (hostname.endsWith(".")) hostname = hostname.slice(0, -1);
    if (port !== "" && !/^\d{1,5}$/.test(port)) throw new URLParseError("Invalid port");
    if (port !== "" && SPECIAL_PORTS[scheme] === String(Number(port))) port = "";
    if (port !== "") port = String(Number(port));

    if (special) {
      if (hostname === "") throw new URLParseError("URL has no host");
      if (!/^[a-z0-9.\-_~%[\]:]+$/i.test(hostname)) throw new URLParseError("Invalid host");
      if (pathname === "") pathname = "/";
    }
  } else if (special) {
    // "https:example.com" style input is not something a browser navigates to.
    throw new URLParseError("URL has no host");
  }

  for (const part of [hostname, pathname, search, hash]) {
    if (FORBIDDEN_CHARS.test(part)) throw new URLParseError("URL contains invalid characters");
  }

  return { scheme, hasAuthority, username, password, hostname, port, pathname, search, hash };
}

export function tryParseURL(input: string): ParsedURL | null {
  try {
    return parseURL(input);
  } catch {
    return null;
  }
}

export function hostOf(url: ParsedURL): string {
  return url.port ? `${url.hostname}:${url.port}` : url.hostname;
}

export function serializeURL(url: ParsedURL): string {
  let out = `${url.scheme}:`;
  if (url.hasAuthority) {
    out += "//";
    if (url.username || url.password) {
      out += url.username;
      if (url.password) out += `:${url.password}`;
      out += "@";
    }
    out += hostOf(url);
  }
  return out + url.pathname + url.search + url.hash;
}

/** decodeURIComponent that never throws and treats "+" as a space when asked. */
export function safeDecode(value: string, plusAsSpace = false): string {
  const input = plusAsSpace ? value.replace(/\+/g, " ") : value;
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

/** Parses "?a=1&b=2" (with or without "?") into ordered decoded pairs. */
export function parseQuery(search: string): Array<[string, string]> {
  const query = search.startsWith("?") ? search.slice(1) : search;
  if (query === "") return [];
  const pairs: Array<[string, string]> = [];
  for (const piece of query.split("&")) {
    if (piece === "") continue;
    const eq = piece.indexOf("=");
    const key = eq >= 0 ? piece.slice(0, eq) : piece;
    const value = eq >= 0 ? piece.slice(eq + 1) : "";
    pairs.push([safeDecode(key, true), safeDecode(value, true)]);
  }
  return pairs;
}

/** Same as parseQuery but keeps the raw (still percent-encoded) values. */
export function parseQueryRaw(search: string): Array<[string, string]> {
  const query = search.startsWith("?") ? search.slice(1) : search;
  if (query === "") return [];
  const pairs: Array<[string, string]> = [];
  for (const piece of query.split("&")) {
    if (piece === "") continue;
    const eq = piece.indexOf("=");
    const key = eq >= 0 ? piece.slice(0, eq) : piece;
    const value = eq >= 0 ? piece.slice(eq + 1) : "";
    pairs.push([safeDecode(key, true), value]);
  }
  return pairs;
}

export function encodeQueryComponent(value: string): string {
  return encodeURIComponent(value).replace(/%20/g, "+");
}

export function serializeQuery(pairs: Array<[string, string]>): string {
  return pairs.map(([k, v]) => `${encodeQueryComponent(k)}=${encodeQueryComponent(v)}`).join("&");
}

/**
 * Resolves `input` against `base` for the common cases converters need
 * (absolute URLs, "/path", "?query", "#hash", "relative/path").
 */
export function resolveURL(input: string, base?: string): ParsedURL {
  const direct = tryParseURL(input);
  if (direct) return direct;
  if (base === undefined) throw new URLParseError("Invalid URL");
  const b = parseURL(base);
  if (input.startsWith("//")) return parseURL(`${b.scheme}:${input}`);
  const origin = b.hasAuthority ? `${b.scheme}://${hostOf(b)}` : `${b.scheme}:`;
  if (input.startsWith("/")) return parseURL(origin + input);
  if (input.startsWith("?")) return parseURL(origin + b.pathname + input);
  if (input.startsWith("#")) return parseURL(origin + b.pathname + b.search + input);
  const dir = b.pathname.slice(0, b.pathname.lastIndexOf("/") + 1);
  const segments: string[] = [];
  for (const seg of (dir + input).split("/")) {
    if (seg === "..") segments.pop();
    else if (seg !== ".") segments.push(seg);
  }
  let path = segments.join("/");
  if (!path.startsWith("/")) path = `/${path}`;
  return parseURL(origin + path);
}
