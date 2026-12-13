/**
 * Compiles swap match definitions into matchers.
 *
 * Path patterns (the friendly default):
 *   /watch?v={id}        path /watch with a "v" query parameter, captured as {id}
 *   /shorts/{id}         {name} captures one path segment
 *   /{user}/status/{id}
 *   /playlist/{rest*}    {name*} captures the rest of the path, slashes included
 *   /*                   * matches anything; each * is captured as {1}, {2}, ...
 *   /watch?v={id}&t={t?} {name?} in the query is optional
 *   /search?q=*          query parameter must exist, any value
 *   /page?mode=dark      query parameter must equal a value
 *
 * Query parameters match by name, in any order, and extra parameters are allowed.
 */
import type { Condition, Match } from "../schema/profile.js";
import { decodedPath, type NormalizedURL } from "./normalize.js";

export type Captures = Record<string, string>;

export interface CompiledMatcher {
  test(url: NormalizedURL): Captures | null;
  /** Higher is more specific. Used to order swaps deterministically. */
  specificity: number;
  /** Names this matcher can capture (numbered wildcards included). */
  captureNames: string[];
}

export class PatternError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PatternError";
  }
}

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

/** Splits at the first "?" that is not inside braces. */
function splitPathAndQuery(pattern: string): [string, string | null] {
  let depth = 0;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === "{") depth++;
    else if (ch === "}") depth = Math.max(0, depth - 1);
    else if (ch === "?" && depth === 0) return [pattern.slice(0, i), pattern.slice(i + 1)];
  }
  return [pattern, null];
}

interface SegmentBuild {
  source: string;
  names: string[];
  literalChars: number;
  captureCount: number;
  wildcardCount: number;
}

/**
 * Converts a glob-like string (with *, {name}, {name*}) into regex source.
 * `segmentClass` is the character class a {name} capture may contain.
 */
function buildGlob(pattern: string, segmentClass: string, startIndex: number): SegmentBuild {
  let source = "";
  const names: string[] = [];
  let literalChars = 0;
  let captureCount = 0;
  let wildcardCount = 0;
  let numbered = startIndex;
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i]!;
    if (ch === "*") {
      numbered++;
      names.push(String(numbered));
      source += "(.*)";
      wildcardCount++;
      i++;
      continue;
    }
    if (ch === "{") {
      const close = pattern.indexOf("}", i);
      if (close < 0) throw new PatternError(`Missing "}" in pattern`);
      let name = pattern.slice(i + 1, close).trim();
      let rest = false;
      if (name.endsWith("*")) {
        rest = true;
        name = name.slice(0, -1);
      }
      if (name.endsWith("?")) throw new PatternError(`Optional captures like {${name}} are only allowed in the query part`);
      if (!NAME_RE.test(name)) throw new PatternError(`"{${name}}" is not a valid capture name. Use letters, numbers and _`);
      if (names.includes(name)) throw new PatternError(`Capture {${name}} is used twice`);
      names.push(name);
      source += rest ? "(.*)" : `(${segmentClass}+)`;
      captureCount++;
      i = close + 1;
      continue;
    }
    if (ch === "}") throw new PatternError(`Unexpected "}" in pattern`);
    source += escapeRegex(ch);
    literalChars++;
    i++;
  }
  return { source, names, literalChars, captureCount, wildcardCount };
}

type QueryRule =
  | { key: string; kind: "exists" }
  | { key: string; kind: "any" }
  | { key: string; kind: "literal"; value: string }
  | { key: string; kind: "capture"; name: string; optional: boolean };

function parseQueryPattern(query: string, taken: string[]): QueryRule[] {
  const rules: QueryRule[] = [];
  for (const piece of query.split("&")) {
    if (piece.trim() === "") continue;
    const eq = piece.indexOf("=");
    const key = decodeSafe(eq >= 0 ? piece.slice(0, eq) : piece);
    if (key === "") throw new PatternError("Empty query parameter name");
    if (eq < 0) {
      rules.push({ key, kind: "exists" });
      continue;
    }
    const value = piece.slice(eq + 1);
    if (value === "*") {
      rules.push({ key, kind: "any" });
      continue;
    }
    const capture = /^\{([^}]*)\}$/.exec(value);
    if (capture) {
      let name = capture[1]!.trim();
      let optional = false;
      if (name.endsWith("?")) {
        optional = true;
        name = name.slice(0, -1);
      }
      if (!NAME_RE.test(name)) throw new PatternError(`"{${name}}" is not a valid capture name. Use letters, numbers and _`);
      if (taken.includes(name)) throw new PatternError(`Capture {${name}} is used twice`);
      taken.push(name);
      rules.push({ key, kind: "capture", name, optional });
      continue;
    }
    if (value.includes("{") || value.includes("*")) {
      throw new PatternError(`Query value "${value}" must be a literal, * or a single {capture}`);
    }
    rules.push({ key, kind: "literal", value: decodeSafe(value) });
  }
  return rules;
}

function decodeSafe(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    return value;
  }
}

function firstValue(pairs: Array<[string, string]>, key: string): string | undefined {
  const hit = pairs.find(([k]) => k === key);
  return hit ? hit[1] : undefined;
}

function applyQueryRules(rules: QueryRule[], url: NormalizedURL, captures: Captures): boolean {
  for (const rule of rules) {
    const decoded = firstValue(url.query, rule.key);
    switch (rule.kind) {
      case "exists":
        if (decoded === undefined) return false;
        break;
      case "any":
        if (decoded === undefined) return false;
        break;
      case "literal":
        if (decoded !== rule.value) return false;
        break;
      case "capture": {
        const raw = firstValue(url.queryRaw, rule.key);
        if (raw === undefined || raw === "") {
          if (!rule.optional) return false;
          captures[rule.name] = "";
        } else {
          captures[rule.name] = raw;
        }
        break;
      }
    }
  }
  return true;
}

function execToCaptures(re: RegExp, subject: string, names: string[]): Captures | null {
  const m = re.exec(subject);
  if (!m) return null;
  const captures: Captures = {};
  names.forEach((name, index) => {
    captures[name] = m[index + 1] ?? "";
  });
  return captures;
}

export function compilePathPattern(pattern: string, caseSensitive = false): CompiledMatcher {
  const trimmed = pattern.trim();
  if (!trimmed.startsWith("/")) throw new PatternError('A path pattern starts with "/", for example /watch?v={id}');
  const [pathPart, queryPart] = splitPathAndQuery(trimmed);
  const hashIndex = pathPart.indexOf("#");
  if (hashIndex >= 0) throw new PatternError("Path patterns can't contain #. Fragments are ignored when matching");
  let path = pathPart;
  if (path.length > 1 && path.endsWith("/")) path = path.replace(/\/+$/, "") || "/";
  const glob = buildGlob(path, "[^/]", 0);
  const re = new RegExp(`^${glob.source}/?$`, caseSensitive ? "" : "i");
  const names = [...glob.names];
  const queryRules = queryPart === null ? [] : parseQueryPattern(queryPart, names);
  for (const rule of queryRules) if (rule.kind === "capture") names.push(rule.name);

  const specificity =
    glob.literalChars * 2 + glob.captureCount * 3 + queryRules.length * 20 - glob.wildcardCount * 5 + (glob.wildcardCount === 0 ? 10 : 0);

  return {
    specificity,
    captureNames: names,
    test(url) {
      const captures = execToCaptures(re, url.path, glob.names);
      if (!captures) return null;
      if (!applyQueryRules(queryRules, url, captures)) return null;
      return captures;
    },
  };
}

export function compileWildcard(pattern: string, caseSensitive = false): CompiledMatcher {
  let p = pattern.trim();
  if (p.startsWith("*://")) p = `https://${p.slice(4)}`;
  if (/^http:\/\//i.test(p)) p = `https://${p.slice(7)}`;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(p)) p = `https://${p}`;
  // Lowercase scheme + host so matching is case-insensitive there even when the path is not.
  const authorityEnd = p.indexOf("/", p.indexOf("://") + 3);
  const head = authorityEnd >= 0 ? p.slice(0, authorityEnd) : p;
  const tail = authorityEnd >= 0 ? p.slice(authorityEnd) : "/*";
  p = head.toLowerCase() + tail;
  const glob = buildGlob(p, "[^/?#&=]", 0);
  // "https://host/*" also matches "https://host" (no path) and trailing slashes.
  const re = new RegExp(`^${glob.source}$`, caseSensitive ? "" : "i");
  return {
    specificity: glob.literalChars * 2 + glob.captureCount * 3 - glob.wildcardCount * 5 - 40,
    captureNames: glob.names,
    test(url) {
      return execToCaptures(re, url.matchHref, glob.names);
    },
  };
}

export function compileRegex(pattern: string, flags = ""): CompiledMatcher {
  let re: RegExp;
  try {
    re = new RegExp(pattern, flags.replace(/[^isu]/g, ""));
  } catch (error) {
    throw new PatternError(`Invalid regular expression: ${(error as Error).message}`);
  }
  const groupNames: string[] = [];
  const named = /\(\?<([A-Za-z_][A-Za-z0-9_]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = named.exec(pattern)) !== null) groupNames.push(m[1]!);
  return {
    specificity: 50 + Math.min(200, Math.floor(pattern.replace(/\\.|[.*+?^${}()|[\]]/g, "").length)),
    captureNames: groupNames,
    test(url) {
      const hit = re.exec(url.matchHref);
      if (!hit) return null;
      const captures: Captures = {};
      hit.slice(1).forEach((value, index) => {
        captures[String(index + 1)] = value ?? "";
      });
      if (hit.groups) for (const [k, v] of Object.entries(hit.groups)) captures[k] = v ?? "";
      return captures;
    },
  };
}

export function compileExact(target: string): CompiledMatcher {
  let t = target.trim().replace(/#.*$/, "");
  if (/^http:\/\//i.test(t)) t = `https://${t.slice(7)}`;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) t = `https://${t}`;
  const strip = (s: string) => s.replace(/\/+(\?|$)/, "$1");
  const comparable = strip(t).toLowerCase();
  return {
    specificity: 100_000,
    captureNames: [],
    test(url) {
      return strip(url.matchHref).toLowerCase() === comparable ? {} : null;
    },
  };
}

const DOMAIN_MATCHER: CompiledMatcher = {
  specificity: -100,
  captureNames: [],
  test: () => ({}),
};

const cache = new Map<string, CompiledMatcher>();

export function compileMatch(match: Match): CompiledMatcher {
  const key = JSON.stringify(match);
  const cached = cache.get(key);
  if (cached) return cached;
  let compiled: CompiledMatcher;
  switch (match.type) {
    case "path":
      compiled = compilePathPattern(match.pattern, match.caseSensitive ?? false);
      break;
    case "wildcard":
      compiled = compileWildcard(match.pattern, match.caseSensitive ?? false);
      break;
    case "regex":
      compiled = compileRegex(match.pattern, match.flags ?? "");
      break;
    case "exact":
      compiled = compileExact(match.url);
      break;
    case "domain":
      compiled = DOMAIN_MATCHER;
      break;
  }
  if (cache.size > 1000) cache.clear();
  cache.set(key, compiled);
  return compiled;
}

const conditionRegexCache = new Map<string, RegExp | null>();
function conditionRegex(source: string): RegExp | null {
  if (conditionRegexCache.has(source)) return conditionRegexCache.get(source) ?? null;
  let re: RegExp | null = null;
  try {
    re = new RegExp(source);
  } catch {
    re = null;
  }
  if (conditionRegexCache.size > 500) conditionRegexCache.clear();
  conditionRegexCache.set(source, re);
  return re;
}

export function conditionsPass(conditions: readonly Condition[], url: NormalizedURL): boolean {
  for (const c of conditions) {
    switch (c.type) {
      case "query": {
        const value = firstValue(url.query, c.name);
        if (c.op === "exists" && value === undefined) return false;
        if (c.op === "absent" && value !== undefined) return false;
        if (c.op === "equals" && value !== (c.value ?? "")) return false;
        if (c.op === "notEquals" && value === (c.value ?? "")) return false;
        if (c.op === "matches") {
          const re = conditionRegex(c.value ?? "");
          if (!re || value === undefined || !re.test(value)) return false;
        }
        break;
      }
      case "path": {
        const re = conditionRegex(c.value);
        if (!re) return false;
        const hit = re.test(decodedPath(url));
        if (c.op === "matches" && !hit) return false;
        if (c.op === "notMatches" && hit) return false;
        break;
      }
      case "host": {
        const equal = url.host === c.value.toLowerCase();
        if (c.op === "equals" && !equal) return false;
        if (c.op === "notEquals" && equal) return false;
        break;
      }
    }
  }
  return true;
}
