/**
 * Profile schema migrations. Each step upgrades a raw object by one version
 * and never throws: anything it can't convert is left for validation to report.
 *
 * Version history
 *   1  The original draft format: `detectionRules` with full-URL patterns,
 *      `destination.scheme`, fallback types original/safari/none/rule.
 *   2  Current: `app`, `domains`, `swaps` with path patterns and templates.
 */
import { CURRENT_SCHEMA_VERSION } from "./profile.js";

type Raw = Record<string, unknown>;

export interface MigrationResult {
  profile: unknown;
  migratedFrom?: number;
  notes: string[];
}

function isObject(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function hostFromPattern(pattern: string): string | null {
  const m = /^(?:[a-z*][a-z0-9+.*-]*:\/\/)?([^/?#]+)/i.exec(pattern.trim());
  if (!m?.[1]) return null;
  let host = m[1].toLowerCase().replace(/:\d+$/, "");
  if (host.startsWith("www.")) host = host.slice(4);
  if (host.includes("*") && !/^\*\.[^*]+$/.test(host)) return null;
  if (!/^(\*\.)?[a-z0-9.-]+\.[a-z0-9-]+$/.test(host)) return null;
  return host;
}

function migrateFallbackV1(value: unknown, notes: string[]): Raw | undefined {
  if (!isObject(value)) return undefined;
  switch (value.type) {
    case "original":
    case "safari":
    case "none":
      return { type: "stay" };
    case "rule":
    case "swap": {
      const id = str(value.ruleId) ?? str(value.swapId);
      if (id) return { type: "swap", swapId: id };
      notes.push("A fallback rule had no rule id and was changed to “try the next swap”.");
      return { type: "next" };
    }
    case "next":
    case "stay":
    case "url":
      return value;
    default:
      return undefined;
  }
}

function v1ToV2(p: Raw, notes: string[]): Raw {
  const rules = Array.isArray(p.detectionRules) ? p.detectionRules.filter(isObject) : [];
  const domains = new Set<string>();
  if (Array.isArray(p.domains)) for (const d of p.domains) if (typeof d === "string") domains.add(d);

  const swaps = rules.map((rule, index) => {
    const pattern = str(rule.pattern) ?? "";
    const matchType = str(rule.matchType) ?? "wildcard";
    if (matchType !== "regex") {
      const host = hostFromPattern(pattern);
      if (host) domains.add(host);
    }
    let match: Raw;
    switch (matchType) {
      case "regex":
        match = { type: "regex", pattern, ...(str(rule.flags) ? { flags: rule.flags } : {}) };
        break;
      case "exact":
        match = { type: "exact", url: pattern };
        break;
      case "domain":
        match = { type: "domain" };
        break;
      case "path":
        match = { type: "path", pattern };
        break;
      default:
        match = { type: "wildcard", pattern };
    }
    const output: Raw = str(rule.converterId)
      ? { type: "converter", converterId: rule.converterId }
      : str(rule.template)
        ? { type: "template", template: rule.template }
        : { type: "converter", converterId: "missing-converter" };
    const swap: Raw = {
      id: str(rule.id) ?? `swap-${index + 1}`,
      name: str(rule.name) ?? `Swap ${index + 1}`,
      enabled: rule.enabled !== false,
      match,
      output,
      priority: typeof rule.priority === "number" ? Math.max(-1000, Math.min(1000, Math.round(rule.priority))) : 0,
    };
    if (Array.isArray(rule.conditions)) swap.conditions = rule.conditions;
    const fb = migrateFallbackV1(rule.fallback, notes);
    if (fb) swap.fallback = fb;
    return swap;
  });

  if (domains.size === 0) notes.push("No domains could be worked out from the old detection rules. Add the app's website domains.");

  const destination = isObject(p.destination) ? p.destination : {};
  const scheme = str(destination.scheme) ?? str(p.scheme) ?? "";
  const extraSchemes = Array.isArray(destination.schemes) ? destination.schemes.filter((s) => typeof s === "string" && s !== scheme) : [];

  const converters = (Array.isArray(p.converters) ? p.converters.filter(isObject) : []).map((c) => ({
    id: c.id,
    name: c.name,
    ...(str(c.description) ? { description: c.description } : {}),
    language: "javascript",
    code: c.code,
    enabled: c.enabled !== false,
  }));

  const out: Raw = {
    schemaVersion: 2,
    id: p.id,
    name: p.name,
    ...(str(p.description) ? { description: p.description } : {}),
    enabled: p.enabled !== false,
    app: {
      scheme,
      extraSchemes,
      ...(str(p.bundleIdentifier) ? { bundleIdentifier: p.bundleIdentifier } : {}),
      ...(str(p.icon) ? { iconURL: p.icon } : str(p.iconURL) ? { iconURL: p.iconURL } : {}),
    },
    domains: [...domains],
    swaps,
    converters,
    ordering: "specificity",
    metadata: isObject(p.metadata) ? p.metadata : {},
  };
  const fallback = migrateFallbackV1(p.fallback, notes);
  if (fallback) out.fallback = fallback;
  if (isObject(p.extensions)) out.extensions = p.extensions;
  return out;
}

export function migrateProfile(raw: unknown): MigrationResult {
  const notes: string[] = [];
  if (!isObject(raw)) return { profile: raw, notes };
  let version = typeof raw.schemaVersion === "number" ? raw.schemaVersion : undefined;
  if (version === undefined) {
    if ("detectionRules" in raw) version = 1;
    else if ("swaps" in raw) version = 2;
    else return { profile: raw, notes };
  }
  if (version > CURRENT_SCHEMA_VERSION) {
    notes.push(`This profile was made with a newer LinkRouter (schema ${version}). Update LinkRouter to use it.`);
    return { profile: raw, notes };
  }
  const startVersion = version;
  let current: Raw = raw;
  if (version === 1) {
    current = v1ToV2(current, notes);
    version = 2;
  }
  const result: MigrationResult = { profile: current, notes };
  if (startVersion !== CURRENT_SCHEMA_VERSION) result.migratedFrom = startVersion;
  return result;
}
