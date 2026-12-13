import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { currentUser, optionalAuth, requireAuth } from "../../middleware/auth.js";
import { noStore } from "../../middleware/security.js";
import * as profiles from "./service.js";

const Changelog = z.string().trim().max(5000).optional();

export function profileRoutes(ctx: AppContext): Router {
  const r = Router();
  const auth = requireAuth(ctx);

  r.get("/", auth, noStore, async (req, res) => {
    res.json({ profiles: await profiles.listOwnProfiles(ctx, currentUser(req).id) });
  });

  r.post("/", auth, async (req, res) => {
    const body = z.object({ profile: z.unknown(), changelog: Changelog }).parse(req.body);
    res.status(201).json(await profiles.createProfile(ctx, currentUser(req).id, body.profile, body.changelog));
  });

  r.get("/:id", optionalAuth(ctx), async (req, res) => {
    const row = await profiles.visibleProfile(ctx, req.params.id as string, req.user?.id);
    const latest = await profiles.latestVersion(ctx.db.pool, row.id);
    res.json(profiles.serializeOwnProfile(row, latest));
  });

  r.patch("/:id", auth, async (req, res) => {
    const body = z
      .object({
        profile: z.unknown().optional(),
        changelog: Changelog,
        // Publishing needs explicit consent, so it has its own endpoint. PATCH can only make a profile private.
        visibility: z.literal("private").optional(),
        baseVersion: z.number().int().min(1).optional(),
      })
      .parse(req.body);
    const input: Parameters<typeof profiles.updateProfile>[3] = {};
    if (body.profile !== undefined) input.profile = body.profile;
    if (body.changelog) input.changelog = body.changelog;
    if (body.visibility) input.visibility = body.visibility;
    if (body.baseVersion !== undefined) input.baseVersion = body.baseVersion;
    res.json(await profiles.updateProfile(ctx, currentUser(req).id, req.params.id as string, input));
  });

  r.delete("/:id", auth, async (req, res) => {
    await profiles.deleteProfile(ctx, currentUser(req).id, req.params.id as string);
    res.status(204).end();
  });

  r.get("/:id/versions", optionalAuth(ctx), async (req, res) => {
    res.json({ versions: await profiles.listVersions(ctx, req.params.id as string, req.user?.id) });
  });

  r.post("/:id/import", optionalAuth(ctx), async (req, res) => {
    res.json(await profiles.importProfile(ctx, req.params.id as string, req.user?.id));
  });

  r.get("/:id/export", optionalAuth(ctx), async (req, res) => {
    const row = await profiles.visibleProfile(ctx, req.params.id as string, req.user?.id);
    const latest = await profiles.latestVersion(ctx.db.pool, row.id);
    res.setHeader("Content-Disposition", `attachment; filename="${row.client_id}.linkrouter.json"`);
    res.json(latest?.profile_json ?? null);
  });

  return r;
}
