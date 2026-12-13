/**
 * Profile validation: migration, structural checks (zod) and semantic checks
 * (references, patterns, templates, schemes and converter code).
 *
 * Run on every import, every AI generation, every backend write and every
 * time the extension loads configuration.
 */
import type { ZodError } from "zod";
import { BLOCKED_SCHEMES, WEB_SCHEMES } from "../engine/destination.js";
import { hostMatchesAny } from "../engine/normalize.js";
import { compileMatch, PatternError } from "../engine/pattern.js";
import { findEntryPoint } from "../engine/runner.js";
import { BUILT_IN_VARIABLES, templateVariables, TemplateError, tokenizeTemplate } from "../engine/template.js";
import { migrateProfile } from "./migrate.js";
import {
  BundleSchema,
  ProfileSchema,
  SharedConfigurationSchema,
  DEFAULT_SETTINGS,
  GlobalSettingsSchema,
  type RoutingProfile,
  type SharedConfiguration,
} from "./profile.js";

export interface Issue {
  path: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  profile?: RoutingProfile;
  errors: Issue[];
  warnings: Issue[];
  migratedFrom?: number;
  notes: string[];
}

export interface ValidateOptions {
  /** Compile converter code to catch syntax errors (never runs it). Default true. */
  checkSyntax?: boolean;
}

function zodIssues(error: ZodError): Issue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join(".") || "(profile)",
    message: issue.message,
  }));
}

const FORBIDDEN_APIS: Array<[RegExp, string]> = [
  [/\bfetch\s*\(/, "fetch() isn't available. Converters can't use the network"],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest isn't available. Converters can't use the network"],
  [/\bWebSocket\b/, "WebSocket isn't available. Converters can't use the network"],
  [/\bimportScripts\s*\(/, "importScripts() isn't available"],
  [/\brequire\s*\(/, "require() isn't available. Converters can't load modules"],
  [/\bimport\s*\(/, "import() isn't available. Converters can't load modules"],
  [/^\s*import\s.+from\s/m, "import statements aren't supported. Put everything in one function"],
  [/^\s*export\s/m, "export isn't needed. Define a plain function"],
];

/** Static checks shared by converters and shouldSwap code. */
export function checkCode(code: string, preferredEntry: "convert" | "shouldSwap", checkSyntax = true): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const [re, message] of FORBIDDEN_APIS) if (re.test(code)) errors.push(message);
  if (/\beval\s*\(/.test(code) || /\bnew\s+Function\s*\(/.test(code)) warnings.push("eval and new Function make converters hard to review");
  if (/\b(setTimeout|setInterval|Promise|async\s)/.test(code)) warnings.push("Converters run synchronously. Timers and async code won't finish");
  const entry = findEntryPoint(code, preferredEntry);
  if (!entry) errors.push(`Define a function, for example "function ${preferredEntry}(${preferredEntry === "convert" ? "url" : "to, from, ctx"}) { ... }"`);
  if (checkSyntax) {
    try {
      // Compiles the source without running it.
      // eslint-disable-next-line @typescript-eslint/no-implied-eval, no-new-func
      new Function(code);
    } catch (error) {
      if (error instanceof SyntaxError) errors.push(`Syntax error: ${error.message}`);
      // Anything else (e.g. a CSP that blocks Function) means the check isn't possible here.
    }
  }
  return { errors, warnings };
}

function literalScheme(template: string): string | null {
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(template);
  return m?.[1] ? m[1].toLowerCase() : null;
}

function wildcardHost(pattern: string): string | null {
  const m = /^(?:[a-z*][a-z0-9+.*-]*:\/\/)?([^/?#]+)/i.exec(pattern.trim());
  const host = m?.[1]?.toLowerCase().replace(/:\d+$/, "") ?? null;
  if (!host || host.includes("{")) return null;
  return host.startsWith("*.") ? host.slice(2) : host.includes("*") ? null : host;
}

function semanticChecks(profile: RoutingProfile, checkSyntax: boolean, errors: Issue[], warnings: Issue[]): void {
  const schemes = [profile.app.scheme, ...profile.app.extraSchemes];
  schemes.forEach((scheme, i) => {
    const path = i === 0 ? "app.scheme" : `app.extraSchemes.${i - 1}`;
    if (BLOCKED_SCHEMES.includes(scheme)) errors.push({ path, message: `"${scheme}" can't be used as an app scheme` });
    if (WEB_SCHEMES.includes(scheme)) errors.push({ path, message: "Use the app's own URL scheme, not http or https" });
  });

  const swapIds = new Set<string>();
  const converterIds = new Set<string>();
  profile.converters.forEach((c, i) => {
    if (converterIds.has(c.id)) errors.push({ path: `converters.${i}.id`, message: `Converter id "${c.id}" is used twice` });
    converterIds.add(c.id);
    const result = checkCode(c.code, "convert", checkSyntax);
    result.errors.forEach((message) => errors.push({ path: `converters.${i}.code`, message }));
    result.warnings.forEach((message) => warnings.push({ path: `converters.${i}.code`, message }));
  });

  if (profile.swaps.length === 0) warnings.push({ path: "swaps", message: "This app has no swaps yet, so no links will open in it" });

  profile.swaps.forEach((swap, i) => {
    const base = `swaps.${i}`;
    if (swapIds.has(swap.id)) errors.push({ path: `${base}.id`, message: `Swap id "${swap.id}" is used twice` });
    swapIds.add(swap.id);

    let captureNames: string[] = [];
    try {
      captureNames = compileMatch(swap.match).captureNames;
    } catch (error) {
      if (error instanceof PatternError || error instanceof SyntaxError) errors.push({ path: `${base}.match`, message: error.message });
      else throw error;
    }
    if (swap.match.type === "path" && swap.match.pattern.includes("://")) {
      errors.push({ path: `${base}.match.pattern`, message: 'Path patterns start at the path, e.g. "/watch?v={id}". Use a wildcard match for full URLs' });
    }
    if (swap.match.type === "wildcard" || swap.match.type === "exact") {
      const host = wildcardHost(swap.match.type === "wildcard" ? swap.match.pattern : swap.match.url);
      if (host && !hostMatchesAny(host, profile.domains)) {
        warnings.push({ path: `${base}.match`, message: `${host} isn't one of this app's domains, so this swap will never run` });
      }
    }
    for (const d of swap.domains ?? []) {
      const bare = d.startsWith("*.") ? d.slice(2) : d;
      if (!hostMatchesAny(bare, profile.domains)) warnings.push({ path: `${base}.domains`, message: `${d} isn't one of this app's domains` });
    }
    (swap.conditions ?? []).forEach((c, ci) => {
      const value = c.type === "query" ? (c.op === "matches" ? c.value : undefined) : c.type === "path" ? c.value : undefined;
      if (value !== undefined) {
        try {
          new RegExp(value);
        } catch (error) {
          errors.push({ path: `${base}.conditions.${ci}.value`, message: `Invalid regular expression: ${(error as Error).message}` });
        }
      }
    });

    if (swap.output.type === "template") {
      try {
        tokenizeTemplate(swap.output.template);
        const scheme = literalScheme(swap.output.template);
        if (!scheme) warnings.push({ path: `${base}.output.template`, message: "The template should start with the app's scheme, e.g. youtube://" });
        else if (!schemes.includes(scheme)) {
          errors.push({ path: `${base}.output.template`, message: `"${scheme}:" isn't one of this app's schemes (${schemes.join(", ")})` });
        }
        const known = new Set<string>([...captureNames, ...BUILT_IN_VARIABLES]);
        for (const name of templateVariables(swap.output.template)) {
          if (!known.has(name)) warnings.push({ path: `${base}.output.template`, message: `{${name}} isn't captured by this swap's pattern, so it will be empty` });
        }
      } catch (error) {
        if (error instanceof TemplateError) errors.push({ path: `${base}.output.template`, message: error.message });
        else throw error;
      }
    } else {
      const cid = swap.output.converterId;
      if (!profile.converters.some((c) => c.id === cid)) errors.push({ path: `${base}.output.converterId`, message: `Converter "${cid}" doesn't exist` });
    }

    if (swap.shouldSwap) {
      const result = checkCode(swap.shouldSwap, "shouldSwap", checkSyntax);
      result.errors.forEach((message) => errors.push({ path: `${base}.shouldSwap`, message }));
    }
    if (swap.fallback?.type === "url") {
      try {
        tokenizeTemplate(swap.fallback.template);
      } catch (error) {
        errors.push({ path: `${base}.fallback.template`, message: (error as Error).message });
      }
    }
  });

  const checkFallbackRef = (path: string, swapId: string | undefined) => {
    if (swapId !== undefined && !profile.swaps.some((s) => s.id === swapId)) errors.push({ path, message: `Fallback swap "${swapId}" doesn't exist` });
  };
  if (profile.fallback?.type === "swap") checkFallbackRef("fallback.swapId", profile.fallback.swapId);
  profile.swaps.forEach((s, i) => {
    if (s.fallback?.type === "swap") checkFallbackRef(`swaps.${i}.fallback.swapId`, s.fallback.swapId);
  });
  if (profile.shouldSwap) {
    const result = checkCode(profile.shouldSwap, "shouldSwap", checkSyntax);
    result.errors.forEach((message) => errors.push({ path: "shouldSwap", message }));
  }
}

export function validateProfile(raw: unknown, options: ValidateOptions = {}): ValidationResult {
  const checkSyntax = options.checkSyntax ?? true;
  const migration = migrateProfile(raw);
  const parsed = ProfileSchema.safeParse(migration.profile);
  const base: Omit<ValidationResult, "ok" | "errors" | "warnings"> = { notes: migration.notes };
  if (migration.migratedFrom !== undefined) base.migratedFrom = migration.migratedFrom;
  if (!parsed.success) return { ...base, ok: false, errors: zodIssues(parsed.error), warnings: [] };
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  semanticChecks(parsed.data, checkSyntax, errors, warnings);
  const result: ValidationResult = { ...base, ok: errors.length === 0, errors, warnings };
  if (errors.length === 0) result.profile = parsed.data;
  return result;
}

// ---------------------------------------------------------------------------
// Import parsing (files, clipboard, AI output)
// ---------------------------------------------------------------------------

export interface ImportResult {
  results: ValidationResult[];
  settings?: unknown;
  error?: string;
}

/** Pulls JSON out of text that may be wrapped in Markdown fences or prose (common with AI output). */
export function extractJSON(text: string): unknown {
  const trimmed = text.trim().replace(/^\uFEFF/, "");
  const attempts: string[] = [trimmed];
  const fence = /```(?:json|JSON)?\s*\n([\s\S]*?)```/.exec(trimmed);
  if (fence?.[1]) attempts.push(fence[1].trim());
  const firstBrace = trimmed.search(/[[{]/);
  const lastBrace = Math.max(trimmed.lastIndexOf("}"), trimmed.lastIndexOf("]"));
  if (firstBrace >= 0 && lastBrace > firstBrace) attempts.push(trimmed.slice(firstBrace, lastBrace + 1));
  for (const candidate of attempts) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try the next form
    }
  }
  throw new Error("No valid JSON found. Paste the profile JSON exactly as the assistant produced it");
}

export function parseImport(text: string, options: ValidateOptions = {}): ImportResult {
  let data: unknown;
  try {
    data = extractJSON(text);
  } catch (error) {
    return { results: [], error: (error as Error).message };
  }
  let items: unknown[];
  let settings: unknown;
  const bundle = BundleSchema.safeParse(data);
  if (bundle.success) {
    items = bundle.data.profiles;
    settings = bundle.data.settings;
  } else if (Array.isArray(data)) items = data;
  else if (data && typeof data === "object" && "profiles" in data && Array.isArray((data as { profiles: unknown }).profiles)) {
    items = (data as { profiles: unknown[] }).profiles;
  } else if (data && typeof data === "object" && "profile" in data) items = [(data as { profile: unknown }).profile];
  else items = [data];
  if (items.length === 0) return { results: [], error: "The file contains no profiles" };
  if (items.length > 200) return { results: [], error: "Too many profiles in one import (200 max)" };
  const out: ImportResult = { results: items.map((item) => validateProfile(item, options)) };
  if (settings !== undefined) out.settings = settings;
  return out;
}

export function exportBundle(profiles: RoutingProfile[], settings?: unknown): string {
  return JSON.stringify(
    { format: "linkrouter.bundle", formatVersion: 1, exportedAt: new Date().toISOString(), profiles, ...(settings ? { settings } : {}) },
    null,
    2,
  );
}

// ---------------------------------------------------------------------------
// Shared configuration (App Group)
// ---------------------------------------------------------------------------

export interface PreparedConfigurationResult {
  config: SharedConfiguration;
  invalid: Array<{ index: number; id?: string; errors: Issue[] }>;
}

/**
 * Parses the App Group configuration. Invalid profiles are skipped rather than
 * breaking routing for every other app. Code syntax isn't re-checked here
 * because the app validated it on save.
 */
export function prepareConfiguration(raw: unknown): PreparedConfigurationResult {
  const parsed = SharedConfigurationSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      config: { formatVersion: 1, version: 0, updatedAt: new Date(0).toISOString(), enabled: false, settings: DEFAULT_SETTINGS, profiles: [] },
      invalid: [{ index: -1, errors: zodIssues(parsed.error) }],
    };
  }
  const profiles: RoutingProfile[] = [];
  const invalid: PreparedConfigurationResult["invalid"] = [];
  parsed.data.profiles.forEach((p, index) => {
    const result = validateProfile(p, { checkSyntax: false });
    if (result.ok && result.profile) profiles.push(result.profile);
    else {
      const entry: { index: number; id?: string; errors: Issue[] } = { index, errors: result.errors };
      const id = (p as { id?: unknown })?.id;
      if (typeof id === "string") entry.id = id;
      invalid.push(entry);
    }
  });
  const settings = GlobalSettingsSchema.safeParse(parsed.data.settings);
  return {
    config: {
      formatVersion: 1,
      version: parsed.data.version,
      updatedAt: parsed.data.updatedAt,
      enabled: parsed.data.enabled,
      settings: settings.success ? settings.data : DEFAULT_SETTINGS,
      profiles,
    },
    invalid,
  };
}
