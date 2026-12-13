import { externalAssistantPrompt } from "@linkrouter/core";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { currentUser, requireAuth } from "../../middleware/auth.js";
import { aiBurstLimiter, noStore } from "../../middleware/security.js";
import * as ai from "./service.js";

export function aiRoutes(ctx: AppContext): Router {
  const r = Router();

  /** Whether server-side generation is available (the app hides the button when it isn't). */
  r.get("/status", (_req, res) => {
    res.json({ enabled: ctx.ai.enabled, provider: ctx.ai.name, perHour: ctx.config.AI_RATE_LIMIT_PER_HOUR });
  });

  /** The same prompt the app's "Copy prompt" button uses. No account needed. */
  r.get("/handoff-prompt", (req, res) => {
    const q = z.object({ description: z.string().max(2000).optional() }).parse(req.query);
    res.type("text/plain").send(externalAssistantPrompt(q.description));
  });

  r.use(requireAuth(ctx), noStore);

  r.post("/generate-profile", aiBurstLimiter, async (req, res) => {
    const body = z.object({ description: z.string().trim().min(5, "Describe the app and its links").max(2000) }).parse(req.body);
    res.json(await ai.generateProfile(ctx, currentUser(req).id, { description: body.description, kind: "generate" }));
  });

  r.post("/modify-profile", aiBurstLimiter, async (req, res) => {
    const body = z.object({ profile: z.unknown(), instruction: z.string().trim().min(3).max(2000) }).parse(req.body);
    res.json(await ai.generateProfile(ctx, currentUser(req).id, { description: body.instruction, existingProfile: body.profile, kind: "modify" }));
  });

  r.post("/explain-profile", aiBurstLimiter, async (req, res) => {
    const body = z.object({ profile: z.unknown() }).parse(req.body);
    res.json(await ai.explainProfile(ctx, currentUser(req).id, body.profile));
  });

  r.get("/generations", async (req, res) => {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) }).parse(req.query);
    res.json({ generations: await ai.listHistory(ctx, currentUser(req).id, q.limit) });
  });

  r.delete("/generations", async (req, res) => {
    await ai.clearHistory(ctx, currentUser(req).id);
    res.status(204).end();
  });

  return r;
}
