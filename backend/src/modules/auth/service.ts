import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { AppContext } from "../../context.js";
import { conflict, HttpError, unauthorized } from "../../errors.js";
import { logger } from "../../logger.js";
import { dummyPasswordHash, hashPassword, verifyPassword } from "./passwords.js";
import { hashOpaqueToken, newOpaqueToken, signAccessToken } from "./tokens.js";

export interface UserRow {
  id: string;
  email: string;
  display_name: string;
  role: "user" | "admin";
  preferences: Record<string, unknown>;
  sync_enabled: boolean;
  token_version: number;
  password_hash: string;
  created_at: Date;
  updated_at: Date;
}

export function publicUser(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    role: u.role,
    preferences: u.preferences,
    syncEnabled: u.sync_enabled,
    createdAt: u.created_at.toISOString(),
    updatedAt: u.updated_at.toISOString(),
  };
}

export interface Session {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  user: ReturnType<typeof publicUser>;
}

async function issueSession(ctx: AppContext, client: Pick<PoolClient, "query">, user: UserRow, familyId: string, deviceName: string | null): Promise<Session> {
  const { token, hash } = newOpaqueToken();
  const expiresAt = new Date(Date.now() + ctx.config.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
  await client.query(
    "INSERT INTO refresh_tokens (user_id, family_id, token_hash, device_name, expires_at) VALUES ($1, $2, $3, $4, $5)",
    [user.id, familyId, hash, deviceName, expiresAt],
  );
  const accessToken = await signAccessToken(ctx.config, { sub: user.id, role: user.role, tv: user.token_version });
  return {
    accessToken,
    accessTokenExpiresIn: ctx.config.ACCESS_TOKEN_TTL_SECONDS,
    refreshToken: token,
    refreshTokenExpiresAt: expiresAt.toISOString(),
    user: publicUser(user),
  };
}

export async function register(ctx: AppContext, input: { email: string; password: string; displayName: string; deviceName?: string }): Promise<Session> {
  const passwordHash = await hashPassword(input.password);
  try {
    return await ctx.db.tx(async (client) => {
      const { rows } = await client.query<UserRow>(
        "INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING *",
        [input.email.trim(), passwordHash, input.displayName.trim()],
      );
      const user = rows[0]!;
      await client.query("INSERT INTO user_settings (user_id) VALUES ($1)", [user.id]);
      return issueSession(ctx, client, user, randomUUID(), input.deviceName ?? null);
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw conflict("An account with this email already exists");
    throw error;
  }
}

export async function login(ctx: AppContext, input: { email: string; password: string; deviceName?: string }): Promise<Session> {
  const user = await ctx.db.one<UserRow>("SELECT * FROM users WHERE lower(email) = lower($1)", [input.email.trim()]);
  const ok = await verifyPassword(input.password, user?.password_hash ?? (await dummyPasswordHash()));
  if (!user || !ok) throw new HttpError(401, "invalid_credentials", "Email or password is incorrect");
  return issueSession(ctx, ctx.db.pool, user, randomUUID(), input.deviceName ?? null);
}

/**
 * Rotates a refresh token. Reusing an already-rotated token revokes the whole
 * token family (someone may have stolen it), signing out that device chain.
 */
export async function refresh(ctx: AppContext, refreshToken: string): Promise<Session> {
  const hash = hashOpaqueToken(refreshToken);
  const outcome = await ctx.db.tx(async (client): Promise<Session | "reused"> => {
    const { rows } = await client.query<{
      id: string;
      user_id: string;
      family_id: string;
      device_name: string | null;
      expires_at: Date;
      revoked_at: Date | null;
    }>("SELECT id, user_id, family_id, device_name, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE", [hash]);
    const row = rows[0];
    if (!row) throw unauthorized("Your session has ended. Sign in again");
    if (row.revoked_at) {
      // Commit the revocation (throwing here would roll it back), then reject below.
      await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL", [row.family_id]);
      logger.warn("Refresh token reuse detected; family revoked", { userId: row.user_id });
      return "reused";
    }
    if (row.expires_at.getTime() < Date.now()) throw unauthorized("Your session has expired. Sign in again");
    const user = (await client.query<UserRow>("SELECT * FROM users WHERE id = $1", [row.user_id])).rows[0];
    if (!user) throw unauthorized();
    const session = await issueSession(ctx, client, user, row.family_id, row.device_name);
    const next = await client.query<{ id: string }>("SELECT id FROM refresh_tokens WHERE token_hash = $1", [hashOpaqueToken(session.refreshToken)]);
    await client.query("UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $2 WHERE id = $1", [row.id, next.rows[0]?.id ?? null]);
    return session;
  });
  if (outcome === "reused") throw unauthorized("Your session has ended. Sign in again");
  return outcome;
}

export async function logout(ctx: AppContext, refreshToken: string): Promise<void> {
  const hash = hashOpaqueToken(refreshToken);
  await ctx.db.query(
    `UPDATE refresh_tokens SET revoked_at = now()
     WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1) AND revoked_at IS NULL`,
    [hash],
  );
}

export async function logoutEverywhere(ctx: AppContext, userId: string): Promise<void> {
  await ctx.db.tx(async (client) => {
    await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
    await client.query("UPDATE users SET token_version = token_version + 1, updated_at = now() WHERE id = $1", [userId]);
  });
}

const RESET_TTL_MS = 60 * 60_000;

/** Always succeeds from the caller's point of view, so it can't be used to find accounts. */
export async function requestPasswordReset(ctx: AppContext, email: string): Promise<void> {
  const user = await ctx.db.one<UserRow>("SELECT * FROM users WHERE lower(email) = lower($1)", [email.trim()]);
  if (!user) return;
  const recent = await ctx.db.one<{ n: string }>(
    "SELECT count(*)::text AS n FROM password_resets WHERE user_id = $1 AND created_at > now() - interval '1 hour'",
    [user.id],
  );
  if (Number(recent?.n ?? 0) >= 3) return;
  const { token, hash } = newOpaqueToken();
  await ctx.db.query("INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, $3)", [user.id, hash, new Date(Date.now() + RESET_TTL_MS)]);
  const link = ctx.config.PASSWORD_RESET_URL.replace("{token}", encodeURIComponent(token));
  await ctx.mailer.send({
    to: user.email,
    subject: "Reset your LinkRouter password",
    text: `Someone asked to reset the password for your LinkRouter account.\n\nOpen this link on your iPhone to choose a new password (valid for 1 hour):\n${link}\n\nIf this wasn't you, you can ignore this email.`,
  });
}

export async function resetPassword(ctx: AppContext, token: string, newPassword: string): Promise<void> {
  const hash = hashOpaqueToken(token);
  const passwordHash = await hashPassword(newPassword);
  await ctx.db.tx(async (client) => {
    const { rows } = await client.query<{ id: string; user_id: string }>(
      "SELECT id, user_id FROM password_resets WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() FOR UPDATE",
      [hash],
    );
    const reset = rows[0];
    if (!reset) throw new HttpError(400, "invalid_token", "This reset link is invalid or has expired");
    await client.query("UPDATE password_resets SET used_at = now() WHERE id = $1", [reset.id]);
    await client.query("UPDATE users SET password_hash = $2, token_version = token_version + 1, updated_at = now() WHERE id = $1", [reset.user_id, passwordHash]);
    await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [reset.user_id]);
  });
}

export async function changePassword(ctx: AppContext, userId: string, currentPassword: string, newPassword: string): Promise<void> {
  const user = await ctx.db.one<UserRow>("SELECT * FROM users WHERE id = $1", [userId]);
  if (!user || !(await verifyPassword(currentPassword, user.password_hash))) throw new HttpError(401, "invalid_credentials", "Current password is incorrect");
  const passwordHash = await hashPassword(newPassword);
  await ctx.db.tx(async (client) => {
    await client.query("UPDATE users SET password_hash = $2, token_version = token_version + 1, updated_at = now() WHERE id = $1", [userId, passwordHash]);
    await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
  });
}

export async function verifyUserPassword(ctx: AppContext, userId: string, password: string): Promise<boolean> {
  const user = await ctx.db.one<UserRow>("SELECT * FROM users WHERE id = $1", [userId]);
  return Boolean(user && (await verifyPassword(password, user.password_hash)));
}
