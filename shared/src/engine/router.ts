/**
 * The generic routing engine.
 *
 * Pipeline: normalise URL -> find profiles by domain -> collect matching swaps
 * -> order them -> decide whether to swap (trigger / shouldSwap) -> convert
 * (template or sandboxed converter) -> validate destination -> apply fallback.
 *
 * Nothing in here knows about specific apps. The platform (Safari extension)
 * performs the actual handoff with the returned decision.
 */
import type { Fallback, GlobalSettings, RoutingProfile, SharedConfiguration, Swap } from "../schema/profile.js";
import { DEFAULT_SETTINGS } from "../schema/profile.js";
import { checkAppDestination, checkWebDestination } from "./destination.js";
import { hostMatchesAny, isWebScheme, normalizeNavigationURL, samePage, type NormalizedURL } from "./normalize.js";
import { compileMatch, conditionsPass, PatternError, type Captures } from "./pattern.js";
import { findEntryPoint, NO_CODE_RUNNER, type CodeRunner } from "./runner.js";
import { renderTemplate, TemplateError } from "./template.js";

export type NavigationType = "link" | "typed" | "redirect" | "reload" | "history" | "inPage" | "unknown";

export interface RouteInput {
  url: string;
  /** The URL the tab showed before this navigation, if any. */
  fromUrl?: string | null;
  /** Skip the trigger check (used by "Open in app" from the extension menu). */
  force?: boolean;
  navigationType?: NavigationType;
}

export interface SwapRef {
  profileId: string;
  profileName: string;
  swapId: string;
  swapName: string;
  scheme: string;
}

export type RouteDecision =
  | ({ action: "swap"; destination: string; trace: string[] } & SwapRef)
  | ({ action: "navigate"; url: string; trace: string[] } & SwapRef)
  | {
      action: "none";
      reason:
        | "disabled"
        | "invalid-url"
        | "not-web"
        | "no-profile"
        | "no-swap"
        | "trigger"
        | "conversion-failed";
      detail?: string;
      match?: SwapRef;
      trace: string[];
    };

export interface MatchContext {
  sameSite: boolean;
  sameSwap: boolean;
  samePage: boolean;
  navigationType: NavigationType;
}

export interface Candidate {
  profile: RoutingProfile;
  profileIndex: number;
  swap: Swap;
  swapIndex: number;
  captures: Captures;
  specificity: number;
}

export function profileMatchesHost(profile: RoutingProfile, host: string): boolean {
  return hostMatchesAny(host, profile.domains);
}

/** All enabled swaps that match `url`, best first. */
export function findCandidates(profiles: readonly RoutingProfile[], url: NormalizedURL, trace?: string[]): Candidate[] {
  const out: Candidate[] = [];
  profiles.forEach((profile, profileIndex) => {
    if (!profile.enabled || !profileMatchesHost(profile, url.host)) return;
    profile.swaps.forEach((swap, swapIndex) => {
      if (!swap.enabled) return;
      if (swap.domains && swap.domains.length > 0 && !hostMatchesAny(url.host, swap.domains)) return;
      let compiled;
      try {
        compiled = compileMatch(swap.match);
      } catch (error) {
        trace?.push(`Swap "${swap.name}" has an invalid pattern: ${(error as Error).message}`);
        return;
      }
      const captures = compiled.test(url);
      if (!captures) return;
      if (!conditionsPass(swap.conditions ?? [], url)) return;
      out.push({
        profile,
        profileIndex,
        swap,
        swapIndex,
        captures,
        specificity: compiled.specificity + (swap.domains?.length ? 5 : 0) + (swap.conditions?.length ?? 0) * 15,
      });
    });
  });
  out.sort((a, b) => {
    if (a.swap.priority !== b.swap.priority) return b.swap.priority - a.swap.priority;
    if (a.profileIndex !== b.profileIndex) return a.profileIndex - b.profileIndex;
    if (a.profile.ordering !== "manual" && a.specificity !== b.specificity) return b.specificity - a.specificity;
    return a.swapIndex - b.swapIndex;
  });
  return out;
}

function ref(c: Candidate): SwapRef {
  return {
    profileId: c.profile.id,
    profileName: c.profile.name,
    swapId: c.swap.id,
    swapName: c.swap.name,
    scheme: c.profile.app.scheme,
  };
}

function allowedSchemes(profile: RoutingProfile): string[] {
  return [profile.app.scheme, ...(profile.app.extraSchemes ?? [])];
}

function evaluateTrigger(
  top: Candidate,
  to: NormalizedURL,
  from: NormalizedURL | null,
  input: RouteInput,
  settings: GlobalSettings,
  runner: CodeRunner,
  trace: string[],
): boolean {
  const fromCandidates = from ? findCandidates([top.profile], from) : [];
  const fromTop = fromCandidates[0] ?? null;
  const ctx: MatchContext = {
    sameSite: from ? profileMatchesHost(top.profile, from.host) : false,
    sameSwap: fromTop !== null && fromTop.swap.id === top.swap.id,
    samePage: from !== null && samePage(from, to),
    navigationType: input.navigationType ?? "unknown",
  };
  const trigger = top.swap.trigger === "default" ? settings.defaultTrigger : top.swap.trigger;
  // Reloading a page or going back/forward to it never bounces you to the app again.
  const revisit = ctx.navigationType === "reload" || ctx.navigationType === "history";
  const builtIn = revisit ? false : trigger === "everyChange" ? !ctx.samePage : !ctx.sameSwap;

  const code = top.swap.shouldSwap ?? top.profile.shouldSwap;
  if (code && code.trim() !== "") {
    const entry = findEntryPoint(code, "shouldSwap");
    if (!entry) {
      trace.push("shouldSwap code has no function. Using the default rule");
      return builtIn;
    }
    const toArg = { url: to.original, swapId: top.swap.id, captures: top.captures };
    const fromArg = from ? { url: from.original, swapId: fromTop?.swap.id ?? null, captures: fromTop?.captures ?? {} } : null;
    const result = runner.run("shouldSwap", code, entry, [toArg, fromArg, ctx], settings.converterTimeoutMs);
    if (result.ok) {
      const decision = Boolean(result.value);
      trace.push(`shouldSwap returned ${decision}`);
      return decision;
    }
    trace.push(`shouldSwap failed (${result.error}). Using the default rule`);
    return builtIn;
  }
  if (revisit) {
    trace.push("Reload or back/forward: not swapping again");
    return false;
  }
  trace.push(
    trigger === "everyChange"
      ? `Trigger "every change": ${builtIn ? "page changed" : "same page"}`
      : `Trigger "default": ${builtIn ? "arrived from elsewhere" : "still on the same swap"}`,
  );
  return builtIn;
}

type Attempt = { ok: true; destination: string } | { ok: false; error: string };

function attemptConversion(
  c: Candidate,
  url: NormalizedURL,
  fromUrl: string | null,
  settings: GlobalSettings,
  runner: CodeRunner,
  trace: string[],
): Attempt {
  let produced: unknown;
  const output = c.swap.output;
  if (output.type === "template") {
    try {
      produced = renderTemplate(output.template, url, c.captures);
    } catch (error) {
      if (error instanceof TemplateError) return { ok: false, error: error.message };
      throw error;
    }
  } else {
    const converter = c.profile.converters.find((cv) => cv.id === output.converterId);
    if (!converter) return { ok: false, error: `Converter "${output.converterId}" doesn't exist` };
    if (!converter.enabled) return { ok: false, error: `Converter "${converter.name}" is turned off` };
    const entry = findEntryPoint(converter.code, "convert");
    if (!entry) return { ok: false, error: `Converter "${converter.name}" doesn't define a function` };
    const ctx = {
      captures: c.captures,
      swapId: c.swap.id,
      swapName: c.swap.name,
      profileId: c.profile.id,
      from: fromUrl,
    };
    const result = runner.run("convert", converter.code, entry, [url.original, ctx], settings.converterTimeoutMs);
    if (!result.ok) return { ok: false, error: `Converter "${converter.name}" failed: ${result.error}` };
    if (result.value === null || result.value === undefined || result.value === "") {
      return { ok: false, error: `Converter "${converter.name}" returned nothing for this link` };
    }
    produced = result.value;
  }
  const check = checkAppDestination(produced, allowedSchemes(c.profile));
  if (!check.ok) return { ok: false, error: check.error };
  trace.push(`"${c.swap.name}" produced ${check.url}`);
  return { ok: true, destination: check.url };
}

function fallbackFor(c: Candidate, settings: GlobalSettings): Fallback {
  return c.swap.fallback ?? c.profile.fallback ?? settings.defaultFallback ?? { type: "next" };
}

export interface PreparedConfiguration {
  enabled: boolean;
  settings: GlobalSettings;
  profiles: RoutingProfile[];
}

export function route(config: PreparedConfiguration | SharedConfiguration, input: RouteInput, runner: CodeRunner = NO_CODE_RUNNER): RouteDecision {
  const trace: string[] = [];
  const settings = { ...DEFAULT_SETTINGS, ...(config.settings ?? {}) };
  if (!config.enabled && !input.force) return { action: "none", reason: "disabled", trace: ["LinkRouter is turned off"] };

  let url: NormalizedURL;
  try {
    url = normalizeNavigationURL(input.url);
  } catch (error) {
    return { action: "none", reason: "invalid-url", detail: (error as Error).message, trace };
  }
  if (!isWebScheme(url.parsed.scheme)) return { action: "none", reason: "not-web", trace: ["Only http and https links are routed"] };

  let from: NormalizedURL | null = null;
  if (input.fromUrl) {
    try {
      from = normalizeNavigationURL(input.fromUrl);
    } catch {
      from = null;
    }
  }

  const profiles = config.profiles as RoutingProfile[];
  if (!profiles.some((p) => p.enabled && profileMatchesHost(p, url.host))) {
    return { action: "none", reason: "no-profile", trace: [`No enabled app handles ${url.host}`] };
  }

  const candidates = findCandidates(profiles, url, trace);
  const top = candidates[0];
  if (!top) return { action: "none", reason: "no-swap", trace: [...trace, `No swap matches ${url.parsed.pathname}${url.parsed.search}`] };
  trace.push(`Matched "${top.profile.name}" → "${top.swap.name}"`);

  if (!input.force && !evaluateTrigger(top, url, from, input, settings, runner, trace)) {
    return { action: "none", reason: "trigger", match: ref(top), trace };
  }

  // Try the top swap, following fallbacks. `visited` prevents fallback loops.
  const visited = new Set<string>();
  let current: Candidate | undefined = top;
  let lastError = "";
  for (let step = 0; current && step < 25; step++) {
    const key = `${current.profile.id}/${current.swap.id}`;
    if (visited.has(key)) {
      trace.push(`Fallback loop at "${current.swap.name}". Stopping`);
      break;
    }
    visited.add(key);

    const attempt = attemptConversion(current, url, input.fromUrl ?? null, settings, runner, trace);
    if (attempt.ok) return { action: "swap", destination: attempt.destination, trace, ...ref(current) };
    lastError = attempt.error;
    trace.push(attempt.error);

    const fallback = fallbackFor(current, settings);
    const failed: Candidate = current;
    current = undefined;
    switch (fallback.type) {
      case "next": {
        const index = candidates.indexOf(failed);
        current = candidates.slice(index + 1).find((c) => !visited.has(`${c.profile.id}/${c.swap.id}`));
        if (current) trace.push(`Trying the next swap "${current.swap.name}"`);
        break;
      }
      case "stay":
        trace.push("Fallback: stay in Safari");
        break;
      case "swap": {
        const target = failed.profile.swaps.find((s) => s.id === fallback.swapId);
        if (!target || !target.enabled) {
          trace.push(`Fallback swap "${fallback.swapId}" doesn't exist or is off`);
          break;
        }
        let captures: Captures = {};
        try {
          captures = compileMatch(target.match).test(url) ?? {};
        } catch (error) {
          if (!(error instanceof PatternError)) throw error;
        }
        current = { ...failed, swap: target, swapIndex: failed.profile.swaps.indexOf(target), captures: { ...failed.captures, ...captures } };
        trace.push(`Fallback: using swap "${target.name}"`);
        break;
      }
      case "url": {
        let rendered: string;
        try {
          rendered = renderTemplate(fallback.template, url, failed.captures);
        } catch (error) {
          trace.push(`Fallback URL template is invalid: ${(error as Error).message}`);
          break;
        }
        const check = checkWebDestination(rendered);
        if (!check.ok) {
          trace.push(check.error);
          break;
        }
        if (samePage(normalizeNavigationURL(check.url), url)) {
          trace.push("Fallback URL is the page you're already on. Staying");
          break;
        }
        trace.push(`Fallback: open ${check.url}`);
        return { action: "navigate", url: check.url, trace, ...ref(failed) };
      }
    }
  }
  return { action: "none", reason: "conversion-failed", detail: lastError, match: ref(top), trace };
}

/** What would happen for this URL, ignoring the trigger. Used by the extension menu and the app's tester. */
export function describe(config: PreparedConfiguration | SharedConfiguration, url: string, runner: CodeRunner = NO_CODE_RUNNER): RouteDecision {
  return route({ ...config, enabled: true }, { url, force: true }, runner);
}
