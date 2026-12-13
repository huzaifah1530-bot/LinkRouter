import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type { Config } from "../config.js";

/** Rejects plain-HTTP requests when REQUIRE_HTTPS is on (behind a proxy, set TRUST_PROXY). */
export function requireHttps(config: Config): RequestHandler {
  return (req, res, next) => {
    if (!config.REQUIRE_HTTPS || req.secure) return next();
    res.status(403).json({ error: { code: "https_required", message: "Use HTTPS" } });
  };
}

/** Per-IP limit for the whole API. In-memory: use a shared store if you run several instances. */
export const apiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Too many requests. Try again in a minute" } },
});

/** Stricter limit for sign-in, registration and password reset. */
export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Too many attempts. Try again later" } },
});

/** Per-IP burst limit for AI endpoints, on top of the per-account limits in the database. */
export const aiBurstLimiter = rateLimit({
  windowMs: 60_000,
  limit: 6,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: { code: "rate_limited", message: "Slow down a little. Try again in a minute" } },
});

/** Stops caches and proxies keeping personal API responses. */
export const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
};
