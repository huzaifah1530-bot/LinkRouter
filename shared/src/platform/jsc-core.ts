/**
 * Entry point for the JavaScriptCore bundle (ios/Shared/Resources/linkrouter-core.js).
 *
 * Loaded once into a trusted JSContext by the iOS app and by the Safari
 * extension's native handler. Every function takes and returns JSON strings
 * so the Swift side never has to bridge JS objects.
 *
 * Profile code is never run in this context. The engine calls
 * `__lr_runCode(kind, code, entry, argsJSON, timeoutMs)`, which Swift
 * implements by creating a fresh, time-limited sandbox context.
 */
import { externalAssistantPrompt, generationSystemPrompt, profileJSONSchema } from "../ai/prompt.js";
import { normalizeNavigationURL } from "../engine/normalize.js";
import { compileMatch, conditionsPass } from "../engine/pattern.js";
import { describe, route, type RouteInput } from "../engine/router.js";
import type { CodeRunner, CodeRunResult } from "../engine/runner.js";
import { renderTemplate } from "../engine/template.js";
import { CURRENT_SCHEMA_VERSION, DEFAULT_SETTINGS, MatchSchema, ConditionSchema, type SharedConfiguration } from "../schema/profile.js";
import { exportBundle, parseImport, prepareConfiguration, validateProfile, type PreparedConfigurationResult } from "../schema/validate.js";
import { CORE_VERSION } from "../version.js";
import type { RoutingProfile } from "../schema/profile.js";

type Bridge = (kind: string, code: string, entry: string, argsJSON: string, timeoutMs: number) => string;

const g = globalThis as unknown as { __lr_runCode?: Bridge; LinkRouterCore?: unknown };

const nativeRunner: CodeRunner = {
  run(kind, code, entry, args, timeoutMs): CodeRunResult {
    const bridge = g.__lr_runCode;
    if (typeof bridge !== "function") return { ok: false, error: "Sandbox unavailable" };
    try {
      const raw = bridge(kind, code, entry, JSON.stringify(args), timeoutMs);
      const parsed = JSON.parse(raw) as CodeRunResult;
      return parsed && typeof parsed === "object" && "ok" in parsed ? parsed : { ok: false, error: "Sandbox returned nothing" };
    } catch (error) {
      return { ok: false, error: String((error as Error)?.message ?? error) };
    }
  },
};

let loaded: PreparedConfigurationResult | null = null;
let loadedVersion = -1;

function safe<T>(fn: () => T): string {
  try {
    return JSON.stringify(fn());
  } catch (error) {
    return JSON.stringify({ error: String((error as Error)?.message ?? error) });
  }
}

function summary(result: PreparedConfigurationResult) {
  const domains = new Set<string>();
  for (const p of result.config.profiles) if (p.enabled) for (const d of p.domains) domains.add(d);
  return {
    version: result.config.version,
    updatedAt: result.config.updatedAt,
    enabled: result.config.enabled,
    settings: result.config.settings,
    domains: [...domains].sort(),
    profileCount: result.config.profiles.length,
    invalid: result.invalid,
  };
}

const LinkRouterCore = {
  coreVersion: CORE_VERSION,
  schemaVersion: CURRENT_SCHEMA_VERSION,

  /** Loads (or reloads) the App Group configuration. Returns a summary including the domain list. */
  loadConfiguration(json: string): string {
    return safe(() => {
      const raw = JSON.parse(json) as { version?: number };
      if (loaded && typeof raw.version === "number" && raw.version === loadedVersion) return summary(loaded);
      loaded = prepareConfiguration(raw);
      loadedVersion = loaded.config.version;
      return summary(loaded);
    });
  },

  loadedVersion(): number {
    return loadedVersion;
  },

  /** Routes with the loaded configuration. Adds the matched profile's domains for the extension's decline tracking. */
  route(inputJSON: string): string {
    return safe(() => {
      const input = JSON.parse(inputJSON) as RouteInput;
      const current = loaded;
      if (!current) return { action: "none", reason: "disabled", trace: ["No configuration loaded"] };
      const decision = route(current.config, input, nativeRunner);
      const profileId = decision.action === "none" ? decision.match?.profileId : decision.profileId;
      const profile = profileId ? current.config.profiles.find((p) => p.id === profileId) : undefined;
      return { ...decision, configVersion: current.config.version, ...(profile ? { profileDomains: profile.domains } : {}) };
    });
  },

  /** What would happen for this URL with the loaded configuration, ignoring the trigger. */
  describe(url: string): string {
    return safe(() => {
      if (!loaded) return { action: "none", reason: "disabled", trace: ["No configuration loaded"] };
      return describe(loaded.config, url, nativeRunner);
    });
  },

  /** Routes with an explicit configuration (used by the app before saving). */
  routeWith(configJSON: string, inputJSON: string): string {
    return safe(() => {
      const prepared = prepareConfiguration(JSON.parse(configJSON));
      return route(prepared.config, JSON.parse(inputJSON) as RouteInput, nativeRunner);
    });
  },

  /** Tests one profile against a URL. `force` ignores the trigger. */
  testProfile(profileJSON: string, url: string, fromUrl: string | null, force: boolean): string {
    return safe(() => {
      const result = validateProfile(JSON.parse(profileJSON));
      if (!result.ok || !result.profile) return { action: "none", reason: "no-profile", trace: result.errors.map((e) => `${e.path}: ${e.message}`) };
      const config: SharedConfiguration = {
        formatVersion: 1,
        version: 0,
        updatedAt: new Date().toISOString(),
        enabled: true,
        settings: DEFAULT_SETTINGS,
        profiles: [{ ...result.profile, enabled: true } as RoutingProfile],
      };
      return route(config, { url, fromUrl, force }, nativeRunner);
    });
  },

  /** Live preview for the swap editor: does this match catch the URL, and what are the captures? */
  previewMatch(matchJSON: string, conditionsJSON: string, url: string): string {
    return safe(() => {
      const match = MatchSchema.parse(JSON.parse(matchJSON));
      const conditions = ConditionSchema.array().parse(JSON.parse(conditionsJSON || "[]"));
      const normalized = normalizeNavigationURL(url);
      const compiled = compileMatch(match);
      const captures = compiled.test(normalized);
      return { matched: captures !== null && conditionsPass(conditions, normalized), captures: captures ?? {}, captureNames: compiled.captureNames };
    });
  },

  previewTemplate(template: string, url: string, capturesJSON: string): string {
    return safe(() => ({ output: renderTemplate(template, normalizeNavigationURL(url), JSON.parse(capturesJSON || "{}")) }));
  },

  validateProfile(json: string): string {
    return safe(() => validateProfile(JSON.parse(json)));
  },

  parseImport(text: string): string {
    return safe(() => parseImport(text));
  },

  exportBundle(profilesJSON: string, settingsJSON: string | null): string {
    try {
      return exportBundle(JSON.parse(profilesJSON) as RoutingProfile[], settingsJSON ? JSON.parse(settingsJSON) : undefined);
    } catch (error) {
      return JSON.stringify({ error: String((error as Error)?.message ?? error) });
    }
  },

  externalPrompt(description: string): string {
    return externalAssistantPrompt(description);
  },

  generationSystemPrompt(): string {
    return generationSystemPrompt();
  },

  profileJSONSchema(): string {
    return profileJSONSchema();
  },
};

g.LinkRouterCore = LinkRouterCore;
