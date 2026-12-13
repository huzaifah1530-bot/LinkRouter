/**
 * AI profile generation: build prompt -> ask the model for JSON -> validate the
 * structure and the profile -> one repair attempt with the errors -> return the
 * profile with explanations, limitations and evidence.
 *
 * Generated schemes are never treated as facts. Unless the catalogue knows the
 * scheme, the result says it's unconfirmed and the app asks the user to test it.
 */
import {
  AIGenerationResultSchema,
  explainSystemPrompt,
  extractJSON,
  generationSystemPrompt,
  generationUserPrompt,
  route,
  validateProfile,
  DEFAULT_SETTINGS,
  type Evidence,
  type Issue,
  type RoutingProfile,
} from "@linkrouter/core";
import type { AppContext } from "../../context.js";
import { HttpError, tooMany } from "../../errors.js";
import { logger } from "../../logger.js";
import { findFacts, isKnownScheme } from "../catalogue/service.js";

type Kind = "generate" | "explain" | "modify";

async function checkRateLimit(ctx: AppContext, userId: string): Promise<void> {
  const row = await ctx.db.one<{ hour: string; day: string }>(
    `SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour')::text AS hour,
            count(*) FILTER (WHERE created_at > now() - interval '1 day')::text AS day
     FROM ai_generations WHERE user_id = $1`,
    [userId],
  );
  if (Number(row?.hour ?? 0) >= ctx.config.AI_RATE_LIMIT_PER_HOUR) throw tooMany("You've reached the hourly AI limit. Try again later");
  if (Number(row?.day ?? 0) >= ctx.config.AI_RATE_LIMIT_PER_DAY) throw tooMany("You've reached today's AI limit. Try again tomorrow");
}

async function saveHistoryAllowed(ctx: AppContext, userId: string): Promise<boolean> {
  const row = await ctx.db.one<{ preferences: Record<string, unknown> }>("SELECT preferences FROM users WHERE id = $1", [userId]);
  return row?.preferences?.saveAIHistory !== false;
}

async function startRecord(ctx: AppContext, userId: string, kind: Kind, description: string | null): Promise<string> {
  const keep = await saveHistoryAllowed(ctx, userId);
  const row = await ctx.db.one<{ id: string }>(
    "INSERT INTO ai_generations (user_id, kind, request_description, generation_status, provider, model) VALUES ($1, $2, $3, 'pending', $4, $5) RETURNING id",
    [userId, kind, keep ? description : null, ctx.ai.name, ctx.ai.model],
  );
  return row!.id;
}

async function finishRecord(
  ctx: AppContext,
  userId: string,
  id: string,
  status: "succeeded" | "invalid" | "failed",
  data: { profile?: unknown; response?: unknown; error?: string },
): Promise<void> {
  const keep = await saveHistoryAllowed(ctx, userId);
  await ctx.db.query("UPDATE ai_generations SET generation_status = $2, generated_profile = $3, response = $4, error = $5 WHERE id = $1", [
    id,
    status,
    keep && data.profile !== undefined ? JSON.stringify(data.profile) : null,
    keep && data.response !== undefined ? JSON.stringify(data.response) : null,
    data.error ?? null,
  ]);
}

interface TestResult {
  input: string;
  expected: string | null;
  actual: string | null;
  matches: boolean;
  note?: string;
}

/** Runs the model's own test URLs through the engine. Converters aren't run on the server, so those are marked. */
function runTestUrls(profile: RoutingProfile, tests: Array<{ input: string; expected: string | null }>): TestResult[] {
  const config = { enabled: true, settings: DEFAULT_SETTINGS, profiles: [{ ...profile, enabled: true }] };
  return tests.slice(0, 20).map((t) => {
    const decision = route(config, { url: t.input, force: true });
    const actual = decision.action === "swap" ? decision.destination : null;
    const usesConverter = decision.action === "none" && decision.reason === "conversion-failed" && (decision.detail ?? "").includes("JavaScript isn't available");
    const result: TestResult = { input: t.input, expected: t.expected, actual, matches: !usesConverter && actual === t.expected };
    if (usesConverter) result.note = "Uses a JavaScript converter. Test it in the app";
    return result;
  });
}

async function askForProfile(ctx: AppContext, system: string, user: string) {
  let text = await ctx.ai.completeJSON({ system, user });
  for (let attempt = 0; attempt < 2; attempt++) {
    let parsed: unknown;
    let problems: Issue[] = [];
    try {
      parsed = extractJSON(text);
    } catch (error) {
      problems = [{ path: "(reply)", message: (error as Error).message }];
    }
    if (parsed !== undefined) {
      const envelope = AIGenerationResultSchema.safeParse(parsed);
      if (envelope.success) {
        const validation = validateProfile(envelope.data.profile);
        if (validation.ok || attempt === 1) return { envelope: envelope.data, validation };
        problems = validation.errors;
      } else {
        problems = envelope.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
      }
    }
    if (attempt === 1) throw new HttpError(502, "ai_invalid_output", "The AI didn't return a usable profile. Try describing the app differently", { errors: problems });
    // One repair round with the exact problems.
    text = await ctx.ai.completeJSON({
      system,
      user: `${user}\n\nYOUR PREVIOUS REPLY\n${text.slice(0, 30_000)}\n\nIT HAD THESE PROBLEMS\n${problems
        .slice(0, 30)
        .map((p) => `- ${p.path}: ${p.message}`)
        .join("\n")}\n\nReturn the corrected JSON object.`,
    });
  }
  throw new HttpError(502, "ai_invalid_output", "The AI didn't return a usable profile");
}

async function finalise(ctx: AppContext, profile: RoutingProfile, evidence: Evidence[]) {
  const known = await isKnownScheme(ctx, profile.app.scheme);
  const allEvidence: Evidence[] = evidence.map((e) => (e.source === "catalogue" && !known ? { ...e, source: "ai" } : e));
  const warnings: string[] = [];
  if (!known) {
    warnings.push(`LinkRouter can't confirm that ${profile.app.scheme}:// exists. Use "Test scheme" in the app before relying on this profile.`);
    allEvidence.push({ claim: `${profile.app.scheme}:// was suggested by the AI and hasn't been confirmed`, source: "ai" });
  }
  const finalProfile: RoutingProfile = {
    ...profile,
    metadata: { ...profile.metadata, source: "ai", verified: false, evidence: allEvidence.slice(0, 30) },
  };
  return { profile: finalProfile, schemeConfirmed: known, warnings };
}

export async function generateProfile(ctx: AppContext, userId: string, input: { description: string; existingProfile?: unknown; kind: "generate" | "modify" }) {
  await checkRateLimit(ctx, userId);
  const recordId = await startRecord(ctx, userId, input.kind, input.description);
  try {
    const facts = await findFacts(ctx, input.description + (input.existingProfile ? JSON.stringify(input.existingProfile).slice(0, 2000) : ""));
    const { envelope, validation } = await askForProfile(ctx, generationSystemPrompt(), generationUserPrompt(input.description, facts, input.existingProfile));
    if (!validation.ok || !validation.profile) {
      const response = { errors: validation.errors, warnings: validation.warnings };
      await finishRecord(ctx, userId, recordId, "invalid", { profile: envelope.profile, response });
      return {
        generationId: recordId,
        valid: false,
        profile: envelope.profile,
        errors: validation.errors,
        warnings: validation.warnings.map((w) => `${w.path}: ${w.message}`),
        explanation: envelope.explanation,
        limitations: envelope.limitations,
        missingInformation: envelope.missingInformation,
        evidence: envelope.evidence,
        tests: [],
        schemeConfirmed: false,
      };
    }
    const done = await finalise(ctx, validation.profile, envelope.evidence);
    const tests = runTestUrls(done.profile, envelope.testUrls);
    const result = {
      generationId: recordId,
      valid: true,
      profile: done.profile,
      errors: [],
      warnings: [...done.warnings, ...validation.warnings.map((w) => `${w.path}: ${w.message}`)],
      explanation: envelope.explanation,
      limitations: envelope.limitations,
      missingInformation: envelope.missingInformation,
      evidence: done.profile.metadata.evidence ?? [],
      tests,
      schemeConfirmed: done.schemeConfirmed,
    };
    await finishRecord(ctx, userId, recordId, "succeeded", { profile: done.profile, response: { explanation: result.explanation, tests } });
    return result;
  } catch (error) {
    await finishRecord(ctx, userId, recordId, "failed", { error: String((error as Error).message ?? error).slice(0, 500) }).catch(() => undefined);
    if (!(error instanceof HttpError)) logger.error("AI generation failed", { error: String(error) });
    throw error instanceof HttpError ? error : new HttpError(502, "ai_failed", "AI generation failed. Try again in a moment");
  }
}

export async function explainProfile(ctx: AppContext, userId: string, rawProfile: unknown) {
  const validation = validateProfile(rawProfile);
  if (!validation.ok || !validation.profile) throw new HttpError(422, "invalid_profile", "The profile isn't valid", { errors: validation.errors });
  await checkRateLimit(ctx, userId);
  const recordId = await startRecord(ctx, userId, "explain", `Explain ${validation.profile.name}`);
  try {
    const text = await ctx.ai.completeJSON({ system: explainSystemPrompt(), user: JSON.stringify(validation.profile, null, 2), maxTokens: 3000 });
    const parsed = extractJSON(text) as { explanation?: unknown; swaps?: unknown; concerns?: unknown };
    const result = {
      explanation: typeof parsed.explanation === "string" ? parsed.explanation : "",
      swaps: Array.isArray(parsed.swaps) ? parsed.swaps.slice(0, 200) : [],
      concerns: Array.isArray(parsed.concerns) ? parsed.concerns.filter((c) => typeof c === "string").slice(0, 30) : [],
    };
    await finishRecord(ctx, userId, recordId, "succeeded", { response: result });
    return result;
  } catch (error) {
    await finishRecord(ctx, userId, recordId, "failed", { error: String((error as Error).message ?? error).slice(0, 500) }).catch(() => undefined);
    throw error instanceof HttpError ? error : new HttpError(502, "ai_failed", "Couldn't explain this profile right now");
  }
}

export async function listHistory(ctx: AppContext, userId: string, limit: number) {
  const { rows } = await ctx.db.query<{
    id: string;
    kind: Kind;
    request_description: string | null;
    generation_status: string;
    generated_profile: unknown;
    created_at: Date;
  }>(
    "SELECT id, kind, request_description, generation_status, generated_profile, created_at FROM ai_generations WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2",
    [userId, limit],
  );
  return rows
    .filter((r) => r.request_description !== null)
    .map((r) => ({
      id: r.id,
      kind: r.kind,
      description: r.request_description,
      status: r.generation_status,
      profile: r.generated_profile,
      createdAt: r.created_at.toISOString(),
    }));
}

export async function clearHistory(ctx: AppContext, userId: string): Promise<void> {
  // Keeps rate-limit counters for the last day but removes their contents.
  await ctx.db.query(
    "UPDATE ai_generations SET request_description = NULL, generated_profile = NULL, response = NULL WHERE user_id = $1",
    [userId],
  );
  await ctx.db.query("DELETE FROM ai_generations WHERE user_id = $1 AND created_at < now() - interval '1 day'", [userId]);
}
