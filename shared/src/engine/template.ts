/**
 * Output templates, e.g. "youtube://watch?v={id}".
 *
 * {name}            a capture from the swap's pattern
 * {query.name}      any query parameter of the original URL (raw)
 * {url}             full original URL           {host}      host name
 * {path}            path without leading "/"    {pathname}  path with leading "/"
 * {query}           query without "?"           {search}    query with "?" (or empty)
 * {fragment}        fragment without "#"        {hash}      fragment with "#" (or empty)
 * {pathAndQuery}    path + search, no leading "/"
 * {name|encode}     filters: encode, decode, lower, upper, trim
 * {{ and }}         literal braces
 */
import type { NormalizedURL } from "./normalize.js";
import { safeDecode } from "../url/parse.js";
import type { Captures } from "./pattern.js";

export const BUILT_IN_VARIABLES = [
  "url",
  "href",
  "origin",
  "scheme",
  "host",
  "hostname",
  "port",
  "path",
  "pathname",
  "query",
  "search",
  "fragment",
  "hash",
  "pathAndQuery",
] as const;

export const TEMPLATE_FILTERS = ["encode", "decode", "lower", "upper", "trim"] as const;

export class TemplateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TemplateError";
  }
}

export interface TemplateToken {
  kind: "text" | "var";
  text: string;
  name?: string;
  filters?: string[];
}

export function tokenizeTemplate(template: string): TemplateToken[] {
  const tokens: TemplateToken[] = [];
  let text = "";
  let i = 0;
  while (i < template.length) {
    const ch = template[i]!;
    if (ch === "{" && template[i + 1] === "{") {
      text += "{";
      i += 2;
      continue;
    }
    if (ch === "}" && template[i + 1] === "}") {
      text += "}";
      i += 2;
      continue;
    }
    if (ch === "{") {
      const close = template.indexOf("}", i);
      if (close < 0) throw new TemplateError('Missing "}" in template');
      const inner = template.slice(i + 1, close).trim();
      const [rawName, ...filters] = inner.split("|").map((s) => s.trim());
      const name = rawName ?? "";
      if (!/^[A-Za-z0-9_]+(\.[A-Za-z0-9_.~-]+)?$/.test(name)) throw new TemplateError(`"{${inner}}" is not a valid template variable`);
      for (const f of filters) {
        if (!(TEMPLATE_FILTERS as readonly string[]).includes(f)) throw new TemplateError(`Unknown filter "${f}". Use ${TEMPLATE_FILTERS.join(", ")}`);
      }
      if (text) tokens.push({ kind: "text", text });
      text = "";
      tokens.push({ kind: "var", text: template.slice(i, close + 1), name, filters });
      i = close + 1;
      continue;
    }
    if (ch === "}") throw new TemplateError('Unexpected "}" in template. Write }} for a literal brace');
    text += ch;
    i++;
  }
  if (text) tokens.push({ kind: "text", text });
  return tokens;
}

/** Names of the variables a template uses (without query.* variables). */
export function templateVariables(template: string): string[] {
  return tokenizeTemplate(template)
    .filter((t) => t.kind === "var" && !t.name!.startsWith("query."))
    .map((t) => t.name!);
}

export function builtInValues(url: NormalizedURL): Record<string, string> {
  const p = url.parsed;
  const pathNoSlash = p.pathname.replace(/^\//, "");
  return {
    url: url.original,
    href: url.original,
    origin: `${p.scheme}://${p.port ? `${p.hostname}:${p.port}` : p.hostname}`,
    scheme: p.scheme,
    host: p.hostname,
    hostname: p.hostname,
    port: p.port,
    path: pathNoSlash,
    pathname: p.pathname,
    query: p.search.replace(/^\?/, ""),
    search: p.search,
    fragment: p.hash.replace(/^#/, ""),
    hash: p.hash,
    pathAndQuery: pathNoSlash + p.search,
  };
}

function applyFilter(value: string, filter: string): string {
  switch (filter) {
    case "encode":
      return encodeURIComponent(safeDecode(value));
    case "decode":
      return safeDecode(value);
    case "lower":
      return value.toLowerCase();
    case "upper":
      return value.toUpperCase();
    case "trim":
      return value.trim();
    default:
      return value;
  }
}

export function renderTemplate(template: string, url: NormalizedURL, captures: Captures): string {
  const builtIns = builtInValues(url);
  let out = "";
  for (const token of tokenizeTemplate(template)) {
    if (token.kind === "text") {
      out += token.text;
      continue;
    }
    const name = token.name!;
    let value: string;
    if (Object.prototype.hasOwnProperty.call(captures, name)) value = captures[name] ?? "";
    else if (name.startsWith("query.")) {
      const key = name.slice(6);
      value = url.queryRaw.find(([k]) => k === key)?.[1] ?? "";
    } else if (Object.prototype.hasOwnProperty.call(builtIns, name)) value = builtIns[name] ?? "";
    else value = "";
    for (const f of token.filters ?? []) value = applyFilter(value, f);
    out += value;
  }
  return out;
}
