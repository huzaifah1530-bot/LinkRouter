import type { RequestHandler } from "express";
import type { AppContext } from "../context.js";
import { forbidden, unauthorized } from "../errors.js";
import { verifyAccessToken } from "../modules/auth/tokens.js";

function bearer(header: string | undefined): string | null {
  if (!header) return null;
  const m = /^Bearer\s+(.+)$/i.exec(header);
  return m?.[1]?.trim() ?? null;
}

async function resolveUser(ctx: AppContext, header: string | undefined) {
  const token = bearer(header);
  if (!token) return null;
  const claims = await verifyAccessToken(ctx.config, token);
  if (!claims) return null;
  // Checks the account still exists and the token wasn't revoked by a password change or "sign out everywhere".
  const row = await ctx.db.one<{ role: "user" | "admin"; token_version: number }>("SELECT role, token_version FROM users WHERE id = $1", [claims.sub]);
  if (!row || row.token_version !== claims.tv) return null;
  return { id: claims.sub, role: row.role };
}

export function requireAuth(ctx: AppContext): RequestHandler {
  return async (req, _res, next) => {
    const user = await resolveUser(ctx, req.headers.authorization);
    if (!user) return next(unauthorized());
    req.user = user;
    next();
  };
}

/** Sets req.user when a valid token is present, but doesn't require one. */
export function optionalAuth(ctx: AppContext): RequestHandler {
  return async (req, _res, next) => {
    const user = await resolveUser(ctx, req.headers.authorization);
    if (user) req.user = user;
    next();
  };
}

export const requireAdmin: RequestHandler = (req, _res, next) => {
  if (req.user?.role !== "admin") return next(forbidden("Admins only"));
  next();
};

export function currentUser(req: { user?: { id: string; role: "user" | "admin" } }) {
  if (!req.user) throw unauthorized();
  return req.user;
}
