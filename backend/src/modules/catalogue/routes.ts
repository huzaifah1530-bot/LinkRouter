import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { listPublicProfiles } from "../community/service.js";
import * as catalogue from "./service.js";

export function catalogueRoutes(ctx: AppContext): Router {
  const r = Router();

  r.get("/apps", async (req, res) => {
    const q = z.object({ q: z.string().trim().max(100).optional(), category: z.string().trim().max(60).optional() }).parse(req.query);
    const filter: { q?: string; category?: string } = {};
    if (q.q) filter.q = q.q;
    if (q.category) filter.category = q.category;
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json({ apps: await catalogue.listApps(ctx, filter) });
  });

  r.get("/apps/:id", async (req, res) => {
    const row = await catalogue.getApp(ctx, req.params.id as string);
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json(catalogue.serializeCatalogueApp(row, true));
  });

  r.get("/apps/:id/profiles", async (req, res) => {
    const row = await catalogue.getApp(ctx, req.params.id as string);
    const q = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), offset: z.coerce.number().int().min(0).max(10_000).default(0) }).parse(req.query);
    res.json(await listPublicProfiles(ctx, { sort: "popular", applicationId: row.id, domains: row.supported_domains, limit: q.limit, offset: q.offset }));
  });

  return r;
}
