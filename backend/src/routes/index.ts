import { CORE_VERSION, CURRENT_SCHEMA_VERSION } from "@linkrouter/core";
import { Router } from "express";
import type { AppContext } from "../context.js";
import { apiLimiter } from "../middleware/security.js";
import { adminRoutes } from "../modules/admin/routes.js";
import { aiRoutes } from "../modules/ai/routes.js";
import { authRoutes } from "../modules/auth/routes.js";
import { catalogueRoutes } from "../modules/catalogue/routes.js";
import { communityRoutes } from "../modules/community/routes.js";
import { profileRoutes } from "../modules/profiles/routes.js";
import { syncRoutes } from "../modules/sync/routes.js";
import { userRoutes } from "../modules/users/routes.js";

export function apiV1(ctx: AppContext): Router {
  const r = Router();
  r.use(apiLimiter);
  r.get("/", (_req, res) => {
    res.json({ name: "LinkRouter API", version: 1, coreVersion: CORE_VERSION, profileSchemaVersion: CURRENT_SCHEMA_VERSION });
  });
  r.use("/auth", authRoutes(ctx));
  r.use("/users", userRoutes(ctx));
  r.use("/profiles", profileRoutes(ctx));
  r.use("/catalogue", catalogueRoutes(ctx));
  r.use("/community", communityRoutes(ctx));
  r.use("/ai", aiRoutes(ctx));
  r.use("/sync", syncRoutes(ctx));
  r.use("/admin", adminRoutes(ctx));
  return r;
}
