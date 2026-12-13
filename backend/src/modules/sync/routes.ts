import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../../context.js";
import { currentUser, requireAuth } from "../../middleware/auth.js";
import { noStore } from "../../middleware/security.js";
import * as sync from "./service.js";

export function syncRoutes(ctx: AppContext): Router {
  const r = Router();
  r.use(requireAuth(ctx), noStore);

  r.get("/", async (req, res) => {
    const q = z.object({ cursor: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    res.json(await sync.pull(ctx, currentUser(req).id, q.cursor));
  });

  r.post("/", async (req, res) => {
    const body = z
      .object({
        changes: z
          .array(
            z.object({
              clientId: z.string().min(1).max(100),
              baseVersion: z.number().int().min(1).nullable(),
              deleted: z.boolean().optional(),
              profile: z.unknown().optional(),
            }),
          )
          .max(200)
          .default([]),
        settings: z.object({ baseVersion: z.number().int().min(1).nullable(), settings: z.record(z.string(), z.unknown()) }).optional(),
      })
      .parse(req.body);
    const changes: sync.PushChange[] = body.changes.map((c) => {
      const change: sync.PushChange = { clientId: c.clientId, baseVersion: c.baseVersion };
      if (c.deleted !== undefined) change.deleted = c.deleted;
      if (c.profile !== undefined) change.profile = c.profile;
      return change;
    });
    res.json(await sync.push(ctx, currentUser(req).id, changes, body.settings));
  });

  return r;
}
