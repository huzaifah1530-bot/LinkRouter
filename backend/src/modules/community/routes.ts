import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { badRequest } from "../../errors.js";
import { currentUser, optionalAuth, requireAuth } from "../../middleware/auth.js";
import * as community from "./service.js";

const ListQuery = z.object({
  category: z.string().trim().max(60).optional(),
  verified: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  q: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(["popular", "recent", "downloads", "rating"]).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

function listOptions(q: z.infer<typeof ListQuery>, sort: community.CommunitySort) {
  const options: Parameters<typeof community.listPublicProfiles>[1] = { sort: q.sort ?? sort, limit: q.limit, offset: q.offset };
  if (q.category) options.category = q.category;
  if (q.verified !== undefined) options.verified = q.verified;
  if (q.q) options.q = q.q;
  return options;
}

export function communityRoutes(ctx: AppContext): Router {
  const r = Router();
  const auth = requireAuth(ctx);

  r.get("/popular", async (req, res) => {
    res.json(await community.listPublicProfiles(ctx, listOptions(ListQuery.parse(req.query), "popular")));
  });
  r.get("/recent", async (req, res) => {
    res.json(await community.listPublicProfiles(ctx, listOptions(ListQuery.parse(req.query), "recent")));
  });
  r.get("/search", async (req, res) => {
    res.json(await community.listPublicProfiles(ctx, listOptions(ListQuery.parse(req.query), "popular")));
  });
  r.get("/categories", async (_req, res) => {
    res.json({ categories: await community.listCategories(ctx) });
  });

  r.get("/profiles/:id", optionalAuth(ctx), async (req, res) => {
    res.json(await community.getCommunityProfile(ctx, req.params.id as string, req.user?.id));
  });

  r.post("/profiles/:id/publish", auth, async (req, res) => {
    const body = z
      .object({
        // The app shows what will be shared and sends consent only after the user confirms.
        consent: z.literal(true, { message: "Publishing needs your explicit consent" }),
        visibility: z.enum(["public", "unlisted"]).default("public"),
      })
      .safeParse(req.body);
    if (!body.success) throw badRequest(body.error.issues[0]?.message ?? "Publishing needs your explicit consent");
    res.json(await community.publish(ctx, currentUser(req).id, req.params.id as string, { visibility: body.data.visibility }));
  });

  r.delete("/profiles/:id/publish", auth, async (req, res) => {
    await community.unpublish(ctx, currentUser(req).id, req.params.id as string);
    res.status(204).end();
  });

  r.post("/profiles/:id/report", auth, async (req, res) => {
    const body = z
      .object({
        reason: z.enum(["malicious", "broken", "spam", "inappropriate", "copyright", "other"]),
        description: z.string().trim().max(2000).default(""),
      })
      .parse(req.body);
    await community.report(ctx, currentUser(req).id, req.params.id as string, body);
    res.status(202).json({ message: "Thanks. We'll take a look." });
  });

  r.post("/profiles/:id/reviews", auth, async (req, res) => {
    const body = z.object({ rating: z.number().int().min(1).max(5), review: z.string().trim().max(2000).default("") }).parse(req.body);
    res.json({ rating: await community.upsertReview(ctx, currentUser(req).id, req.params.id as string, body) });
  });

  r.get("/profiles/:id/reviews", optionalAuth(ctx), async (req, res) => {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), offset: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    res.json(await community.listReviews(ctx, req.params.id as string, req.user?.id, q.limit, q.offset));
  });

  return r;
}
