import { validateProfile } from "@linkrouter/core";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { notFound, unprocessable } from "../../errors.js";
import { requireAdmin, requireAuth } from "../../middleware/auth.js";
import { noStore } from "../../middleware/security.js";
import { getApp, serializeCatalogueApp, type CatalogueRow } from "../catalogue/service.js";

/** Catalogue management and moderation. Admins are set directly in the database (users.role = 'admin'). */
export function adminRoutes(ctx: AppContext): Router {
  const r = Router();
  r.use(requireAuth(ctx), requireAdmin, noStore);

  const AppBody = z.object({
    name: z.string().trim().min(1).max(120),
    bundleIdentifier: z.string().max(255).nullable().optional(),
    iconURL: z.string().url().max(2000).nullable().optional(),
    description: z.string().max(2000).default(""),
    category: z.string().max(60).default("Other"),
    domains: z.array(z.string().min(1).max(253)).max(100),
    schemes: z.array(z.string().regex(/^[a-z][a-z0-9+.-]*$/)).min(1).max(10),
    symbol: z.string().max(80).nullable().optional(),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().optional(),
    deepLinks: z.array(z.object({ name: z.string().max(100), example: z.string().max(500) })).max(30).default([]),
    compatibility: z.array(z.string().max(500)).max(30).default([]),
    evidence: z.array(z.object({ claim: z.string().max(500), source: z.string().max(30), url: z.string().max(2000).optional() })).max(30).default([]),
    defaultProfile: z.unknown().optional(),
  });

  r.put("/catalogue/apps/:id", async (req, res) => {
    const id = z.string().regex(/^[a-z0-9][a-z0-9._-]*$/).max(100).parse(req.params.id);
    const body = AppBody.parse(req.body);
    let defaultProfile: unknown = null;
    if (body.defaultProfile !== undefined) {
      const result = validateProfile(body.defaultProfile);
      if (!result.ok) throw unprocessable("The default profile isn't valid", { errors: result.errors });
      defaultProfile = result.profile;
    }
    await ctx.db.query(
      `INSERT INTO application_catalogue (id, name, bundle_identifier, icon_url, description, category, supported_domains, known_schemes,
         symbol, color, deep_links, compatibility, evidence, default_profile)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, bundle_identifier = EXCLUDED.bundle_identifier, icon_url = EXCLUDED.icon_url,
         description = EXCLUDED.description, category = EXCLUDED.category, supported_domains = EXCLUDED.supported_domains,
         known_schemes = EXCLUDED.known_schemes, symbol = EXCLUDED.symbol, color = EXCLUDED.color, deep_links = EXCLUDED.deep_links,
         compatibility = EXCLUDED.compatibility, evidence = EXCLUDED.evidence, default_profile = EXCLUDED.default_profile, updated_at = now()`,
      [
        id,
        body.name,
        body.bundleIdentifier ?? null,
        body.iconURL ?? null,
        body.description,
        body.category,
        body.domains.map((d) => d.toLowerCase()),
        body.schemes,
        body.symbol ?? null,
        body.color ?? null,
        JSON.stringify(body.deepLinks),
        JSON.stringify(body.compatibility),
        JSON.stringify(body.evidence),
        defaultProfile === null ? null : JSON.stringify(defaultProfile),
      ],
    );
    res.json(serializeCatalogueApp(await getApp(ctx, id), true));
  });

  r.delete("/catalogue/apps/:id", async (req, res) => {
    const result = await ctx.db.query("DELETE FROM application_catalogue WHERE id = $1", [req.params.id]);
    if (!result.rowCount) throw notFound("App not found");
    res.status(204).end();
  });

  r.get("/reports", async (req, res) => {
    const q = z.object({ status: z.enum(["open", "reviewing", "resolved", "dismissed"]).default("open") }).parse(req.query);
    const { rows } = await ctx.db.query(
      `SELECT r.id, r.profile_id, r.reason, r.description, r.status, r.created_at, p.name AS profile_name, p.hidden
       FROM profile_reports r JOIN routing_profiles p ON p.id = r.profile_id
       WHERE r.status = $1 ORDER BY r.created_at ASC LIMIT 200`,
      [q.status],
    );
    res.json({ reports: rows });
  });

  r.patch("/reports/:id", async (req, res) => {
    const body = z
      .object({ status: z.enum(["reviewing", "resolved", "dismissed"]), note: z.string().max(2000).optional(), hideProfile: z.boolean().optional() })
      .parse(req.body);
    const report = await ctx.db.one<{ profile_id: string }>(
      `UPDATE profile_reports SET status = $2, resolution_note = $3, resolved_at = CASE WHEN $2 IN ('resolved','dismissed') THEN now() ELSE NULL END
       WHERE id = $1 RETURNING profile_id`,
      [req.params.id, body.status, body.note ?? null],
    );
    if (!report) throw notFound("Report not found");
    if (body.hideProfile !== undefined) await ctx.db.query("UPDATE routing_profiles SET hidden = $2, updated_at = now() WHERE id = $1", [report.profile_id, body.hideProfile]);
    res.status(204).end();
  });

  r.patch("/profiles/:id", async (req, res) => {
    const body = z.object({ verified: z.boolean().optional(), hidden: z.boolean().optional() }).parse(req.body);
    const row = await ctx.db.one(
      "UPDATE routing_profiles SET verified = COALESCE($2, verified), hidden = COALESCE($3, hidden), updated_at = now() WHERE id = $1 RETURNING id, verified, hidden",
      [req.params.id, body.verified ?? null, body.hidden ?? null],
    );
    if (!row) throw notFound("Profile not found");
    res.json(row);
  });

  return r;
}

export type { CatalogueRow };
