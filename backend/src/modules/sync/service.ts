/**
 * Device synchronisation.
 *
 * Pull: GET /sync?cursor=N returns every profile (including deletions) and the
 * settings document changed after cursor N. The cursor is a server-side
 * sequence number, so device clocks don't matter.
 *
 * Push: each change carries the version it was based on. If the server has
 * moved on, the change is returned as a conflict with the server copy and the
 * device decides (newest edit wins in the app). Every version is kept on the
 * server, so a conflict never loses data.
 */
import { validateProfile, type RoutingProfile } from "@linkrouter/core";
import type { AppContext } from "../../context.js";
import { HttpError } from "../../errors.js";
import { latestVersion, upsertProfileVersion, type ProfileRow, type VersionRow } from "../profiles/service.js";

export interface PushChange {
  clientId: string;
  baseVersion: number | null;
  deleted?: boolean;
  profile?: unknown;
}

export interface PushSettings {
  baseVersion: number | null;
  settings: Record<string, unknown>;
}

async function ensureSyncEnabled(ctx: AppContext, userId: string): Promise<void> {
  const row = await ctx.db.one<{ sync_enabled: boolean }>("SELECT sync_enabled FROM users WHERE id = $1", [userId]);
  if (!row?.sync_enabled) throw new HttpError(409, "sync_disabled", "Cloud sync is turned off for this account");
}

function serverEntry(row: ProfileRow, version: VersionRow | null) {
  return {
    clientId: row.client_id,
    serverId: row.id,
    version: row.current_version,
    deleted: row.deleted_at !== null,
    visibility: row.visibility,
    updatedAt: row.updated_at.toISOString(),
    profile: row.deleted_at ? null : (version?.profile_json ?? null),
  };
}

export async function pull(ctx: AppContext, userId: string, cursor: number) {
  await ensureSyncEnabled(ctx, userId);
  const { rows } = await ctx.db.query<ProfileRow & { profile_json: RoutingProfile | null }>(
    `SELECT p.*, v.profile_json FROM routing_profiles p
     LEFT JOIN routing_profile_versions v ON v.profile_id = p.id AND v.version_number = p.current_version
     WHERE p.owner_id = $1 AND p.sync_seq > $2
     ORDER BY p.sync_seq ASC LIMIT 500`,
    [userId, cursor],
  );
  const settings = await ctx.db.one<{ settings_json: Record<string, unknown>; version: number; sync_seq: string; updated_at: Date }>(
    "SELECT settings_json, version, sync_seq, updated_at FROM user_settings WHERE user_id = $1",
    [userId],
  );
  let next = cursor;
  for (const r of rows) next = Math.max(next, Number(r.sync_seq));
  const settingsChanged = settings !== null && Number(settings.sync_seq) > cursor;
  if (settingsChanged) next = Math.max(next, Number(settings.sync_seq));
  return {
    cursor: next,
    hasMore: rows.length === 500,
    profiles: rows.map((r) => ({
      clientId: r.client_id,
      serverId: r.id,
      version: r.current_version,
      deleted: r.deleted_at !== null,
      visibility: r.visibility,
      updatedAt: r.updated_at.toISOString(),
      profile: r.deleted_at ? null : r.profile_json,
    })),
    settings: settingsChanged ? { version: settings.version, settings: settings.settings_json, updatedAt: settings.updated_at.toISOString() } : null,
  };
}

export async function push(ctx: AppContext, userId: string, changes: PushChange[], settings?: PushSettings) {
  await ensureSyncEnabled(ctx, userId);
  const applied: Array<{ clientId: string; version: number; serverId: string; deleted: boolean }> = [];
  const conflicts: Array<ReturnType<typeof serverEntry>> = [];
  const rejected: Array<{ clientId: string; errors: unknown }> = [];

  for (const change of changes) {
    if (change.deleted) {
      await ctx.db.tx(async (client) => {
        const row = (
          await client.query<ProfileRow>("SELECT * FROM routing_profiles WHERE owner_id = $1 AND client_id = $2 FOR UPDATE", [userId, change.clientId])
        ).rows[0];
        if (!row) return;
        if (change.baseVersion !== null && row.current_version !== change.baseVersion && row.deleted_at === null) {
          conflicts.push(serverEntry(row, await latestVersion(client, row.id)));
          return;
        }
        const updated = (
          await client.query<ProfileRow>(
            `UPDATE routing_profiles SET deleted_at = COALESCE(deleted_at, now()), visibility = 'private', published_at = NULL,
               sync_seq = nextval('sync_seq'), updated_at = now() WHERE id = $1 RETURNING *`,
            [row.id],
          )
        ).rows[0]!;
        applied.push({ clientId: updated.client_id, version: updated.current_version, serverId: updated.id, deleted: true });
      });
      continue;
    }

    const result = validateProfile(change.profile);
    if (!result.ok || !result.profile) {
      rejected.push({ clientId: change.clientId, errors: result.errors });
      continue;
    }
    if (result.profile.id !== change.clientId) {
      rejected.push({ clientId: change.clientId, errors: [{ path: "id", message: "Profile id doesn't match clientId" }] });
      continue;
    }
    const profile = result.profile;
    try {
      await ctx.db.tx(async (client) => {
        // baseVersion null means "new on this device": if the server already has this id, that's a conflict (expected version 0).
        const { row } = await upsertProfileVersion(client, userId, profile, { expectedVersion: change.baseVersion ?? 0, changelog: "Synced from device" });
        applied.push({ clientId: row.client_id, version: row.current_version, serverId: row.id, deleted: false });
      });
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) {
        const row = await ctx.db.one<ProfileRow>("SELECT * FROM routing_profiles WHERE owner_id = $1 AND client_id = $2", [userId, change.clientId]);
        if (row) conflicts.push(serverEntry(row, await latestVersion(ctx.db.pool, row.id)));
        continue;
      }
      throw error;
    }
  }

  let settingsResult: { version: number; conflict: boolean; settings?: Record<string, unknown> } | null = null;
  if (settings) {
    const json = JSON.stringify(settings.settings);
    if (json.length > 64_000) throw new HttpError(413, "too_large", "Settings are too large");
    const updated = await ctx.db.one<{ version: number }>(
      `UPDATE user_settings SET settings_json = $2::jsonb, version = version + 1, sync_seq = nextval('sync_seq'), updated_at = now()
       WHERE user_id = $1 AND ($3::int IS NULL OR version = $3) RETURNING version`,
      [userId, json, settings.baseVersion],
    );
    if (updated) settingsResult = { version: updated.version, conflict: false };
    else {
      const current = await ctx.db.one<{ version: number; settings_json: Record<string, unknown> }>(
        "SELECT version, settings_json FROM user_settings WHERE user_id = $1",
        [userId],
      );
      settingsResult = { version: current?.version ?? 0, conflict: true, settings: current?.settings_json ?? {} };
    }
  }

  const cursor = await ctx.db.one<{ seq: string }>(
    `SELECT GREATEST(COALESCE((SELECT max(sync_seq) FROM routing_profiles WHERE owner_id = $1), 0),
                     COALESCE((SELECT sync_seq FROM user_settings WHERE user_id = $1), 0))::text AS seq`,
    [userId],
  );
  return { applied, conflicts, rejected, settings: settingsResult, cursor: Number(cursor?.seq ?? 0) };
}
