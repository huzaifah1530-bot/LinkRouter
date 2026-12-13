import express from "express";
import helmet from "helmet";
import type { AppContext } from "./context.js";
import { errorHandler, notFoundHandler } from "./errors.js";
import { requireHttps } from "./middleware/security.js";
import { apiV1 } from "./routes/index.js";

export function createApp(ctx: AppContext): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", ctx.config.trustProxy);
  app.use(helmet());
  app.use(requireHttps(ctx.config));

  // The iOS app doesn't need CORS. Only listed web origins (e.g. an admin site) get it.
  if (ctx.config.corsOrigins.length > 0) {
    app.use((req, res, next) => {
      const origin = req.headers.origin;
      if (origin && ctx.config.corsOrigins.includes(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE");
        if (req.method === "OPTIONS") return void res.status(204).end();
      }
      next();
    });
  }

  app.use(express.json({ limit: "512kb" }));

  app.get("/health", async (_req, res) => {
    try {
      await ctx.db.query("SELECT 1");
      res.json({ status: "ok" });
    } catch {
      res.status(503).json({ status: "database unavailable" });
    }
  });

  app.use("/api/v1", apiV1(ctx));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
