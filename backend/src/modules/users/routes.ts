import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { HttpError, notFound } from "../../errors.js";
import { currentUser, requireAuth } from "../../middleware/auth.js";
import { noStore } from "../../middleware/security.js";
import { publicUser, verifyUserPassword, type UserRow } from "../auth/service.js";

const Preferences = z
  .object({
    /** Keep AI requests and results in history. When false only a counter row is kept for rate limiting. */
    saveAIHistory: z.boolean().optional(),
    defaultVisibility: z.enum(["private", "unlisted", "public"]).optional(),
  })
  .catchall(z.union([z.string().max(500), z.number(), z.boolean(), z.null()]))
  .refine((p) => Object.keys(p).length <= 50, "Too many preferences");

export function userRoutes(ctx: AppContext): Router {
  const r = Router();
  r.use(requireAuth(ctx), noStore);

  r.get("/me", async (req, res) => {
    const user = await ctx.db.one<UserRow>("SELECT * FROM users WHERE id = $1", [currentUser(req).id]);
    if (!user) throw notFound();
    res.json(publicUser(user));
  });

  r.patch("/me", async (req, res) => {
    const body = z
      .object({
        displayName: z.string().trim().min(1).max(60).optional(),
        preferences: Preferences.optional(),
        syncEnabled: z.boolean().optional(),
      })
      .parse(req.body);
    const user = await ctx.db.one<UserRow>(
      `UPDATE users SET
         display_name = COALESCE($2, display_name),
         preferences = CASE WHEN $3::jsonb IS NULL THEN preferences ELSE preferences || $3::jsonb END,
         sync_enabled = COALESCE($4, sync_enabled),
         updated_at = now()
       WHERE id = $1 RETURNING *`,
      [currentUser(req).id, body.displayName ?? null, body.preferences ? JSON.stringify(body.preferences) : null, body.syncEnabled ?? null],
    );
    if (!user) throw notFound();
    res.json(publicUser(user));
  });

  /** Deletes the account and everything it owns, including published profiles. Requires the password. */
  r.delete("/me", async (req, res) => {
    const body = z.object({ password: z.string().min(1).max(200) }).parse(req.body ?? {});
    const userId = currentUser(req).id;
    if (!(await verifyUserPassword(ctx, userId, body.password))) throw new HttpError(401, "invalid_credentials", "Password is incorrect");
    await ctx.db.query("DELETE FROM users WHERE id = $1", [userId]);
    res.status(204).end();
  });

  return r;
}
