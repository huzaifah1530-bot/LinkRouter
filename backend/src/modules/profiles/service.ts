import { validateProfile, type RoutingProfile } from "@linkrouter/core";
import type { PoolClient } from "pg";
import type { AppContext } from "../../context.js";
import type { Queryable } from "../../database/pool.js";
import { badRequest, conflict, notFound, unprocessable } from "../../errors.js";

export type Visibility = "private" | "unlisted" | "public";

export interface ProfileRow {
  id: string;
  owner_id: string;
  client_id: string;
  application_id: string | null;
  name: string;
  description: string;
  scheme: string;
  domains: string[];
  category: string | null;
  visibility: Visibility;
  current_version: number;
  verified: boolean;
  hidden: boolean;
  published_at: Date | null;
  forked_from: string | null;
  download_count: number;
  rating_count: number;
  rating_sum: number;
  sync_seq: string;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface VersionRow {
  id: string;
  profile_id: string;
  version_number: number;
  schema_version: number;
  profile_json: RoutingProfile;
  changelog: string;
  created_at: Date;
}

/** Deterministic JSON so "did the profile change?" doesn't depend on key order. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Validates (and migrates) profile JSON or throws 422 with every problem found. */
export function validateOrThrow(raw: unknown): RoutingProfile {
  const result = validateProfile(raw);
  if (!result.ok || !result.profile) throw unprocessable("The profile isn't valid", { errors: result.errors, warnings: result.warnings });
  return result.profile;
}

/** Fields that don't count as a change: they're managed by the server or vary per device. */
function comparable(profile: RoutingProfile): string {
  const { metadata, enabled: _enabled, ...rest } = profile;
  const { updatedAt: _u, version: _v, ...meta } = metadata ?? {};
  return stableStringify({ ...rest, metadata: meta });
}

async function resolveApplicationId(db: Queryable, profile: RoutingProfile): Promise<string | null> {
  const catalogueId = profile.metadata?.catalogueId;
  if (catalogueId) {
    const hit = await db.query<{ id: string }>("SELECT id FROM application_catalogue WHERE id = $1", [catalogueId]);
    if (hit.rows[0]) return hit.rows[0].id;
  }
  const byScheme = await db.query<{ id: string }>("SELECT id FROM application_catalogue WHERE $1 = ANY(known_schemes) ORDER BY id LIMIT 1", [profile.app.scheme]);
  return byScheme.rows[0]?.id ?? null;
}

function withServerVersion(profile: RoutingProfile, version: number): RoutingProfile {
  return { ...profile, metadata: { ...profile.metadata, version, updatedAt: new Date().toISOString() } };
}

export function serializeOwnProfile(row: ProfileRow, latest?: VersionRow | null) {
  return {
    id: row.id,
    clientId: row.client_id,
    applicationId: row.application_id,
    name: row.name,
    description: row.description,
    scheme: row.scheme,
    domains: row.domains,
    category: row.category,
    visibility: row.visibility,
    currentVersion: row.current_version,
    verified: row.verified,
    hidden: row.hidden,
    publishedAt: row.published_at?.toISOString() ?? null,
    downloads: row.download_count,
    rating: { average: row.rating_count ? Math.round((row.rating_sum / row.rating_count) * 10) / 10 : null, count: row.rating_count },
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    ...(latest ? { profile: latest.profile_json } : {}),
  };
}

export async function latestVersion(db: Queryable, profileId: string): Promise<VersionRow | null> {
  const { rows } = await db.query<VersionRow>(
    "SELECT v.* FROM routing_profile_versions v JOIN routing_profiles p ON p.id = v.profile_id AND v.version_number = p.current_version WHERE p.id = $1",
    [profileId],
  );
  return rows[0] ?? null;
}

/** Inserts a profile or, when one with the same client id exists, a new version of it. Used by create, update and sync. */
export async function upsertProfileVersion(
  client: PoolClient,
  ownerId: string,
  profile: RoutingProfile,
  options: { changelog?: string; expectedVersion?: number | null; createOnly?: boolean },
): Promise<{ row: ProfileRow; version: VersionRow; changed: boolean }> {
  const existing = (
    await client.query<ProfileRow>("SELECT * FROM routing_profiles WHERE owner_id = $1 AND client_id = $2 FOR UPDATE", [ownerId, profile.id])
  ).rows[0];
  const applicationId = await resolveApplicationId(client, profile);

  if (!existing) {
    const stored = withServerVersion(profile, 1);
    const row = (
      await client.query<ProfileRow>(
        `INSERT INTO routing_profiles (owner_id, client_id, application_id, name, description, scheme, domains, category)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [ownerId, profile.id, applicationId, profile.name, profile.description ?? "", profile.app.scheme, profile.domains, profile.app.category ?? null],
      )
    ).rows[0]!;
    const version = (
      await client.query<VersionRow>(
        "INSERT INTO routing_profile_versions (profile_id, version_number, schema_version, profile_json, changelog) VALUES ($1, 1, $2, $3, $4) RETURNING *",
        [row.id, stored.schemaVersion, JSON.stringify(stored), options.changelog ?? "First version"],
      )
    ).rows[0]!;
    return { row, version, changed: true };
  }

  if (options.createOnly && !existing.deleted_at) throw conflict(`You already have a profile with the id "${profile.id}"`);
  if (options.expectedVersion !== undefined && options.expectedVersion !== null && options.expectedVersion !== existing.current_version) {
    throw conflict("This profile changed on another device", { serverVersion: existing.current_version });
  }

  const current = await latestVersion(client, existing.id);
  const changed = !current || comparable(current.profile_json) !== comparable(profile) || existing.deleted_at !== null;
  if (!changed && current) return { row: existing, version: current, changed: false };

  const nextVersion = existing.current_version + 1;
  const stored = withServerVersion(profile, nextVersion);
  const version = (
    await client.query<VersionRow>(
      "INSERT INTO routing_profile_versions (profile_id, version_number, schema_version, profile_json, changelog) VALUES ($1,$2,$3,$4,$5) RETURNING *",
      [existing.id, nextVersion, stored.schemaVersion, JSON.stringify(stored), options.changelog ?? ""],
    )
  ).rows[0]!;
  const row = (
    await client.query<ProfileRow>(
      `UPDATE routing_profiles SET
         application_id = $2, name = $3, description = $4, scheme = $5, domains = $6, category = $7,
         current_version = $8, deleted_at = NULL, sync_seq = nextval('sync_seq'), updated_at = now()
       WHERE id = $1 RETURNING *`,
      [existing.id, applicationId, profile.name, profile.description ?? "", profile.app.scheme, profile.domains, profile.app.category ?? null, nextVersion],
    )
  ).rows[0]!;
  return { row, version, changed: true };
}

export async function listOwnProfiles(ctx: AppContext, ownerId: string) {
  const { rows } = await ctx.db.query<ProfileRow>(
    "SELECT * FROM routing_profiles WHERE owner_id = $1 AND deleted_at IS NULL ORDER BY updated_at DESC",
    [ownerId],
  );
  return rows.map((r) => serializeOwnProfile(r));
}

export async function createProfile(ctx: AppContext, ownerId: string, raw: unknown, changelog?: string) {
  const profile = validateOrThrow(raw);
  return ctx.db.tx(async (client) => {
    const { row, version } = await upsertProfileVersion(client, ownerId, profile, { createOnly: true, ...(changelog ? { changelog } : {}) });
    return serializeOwnProfile(row, version);
  });
}

/** Loads a profile the viewer may see: their own, or a published one that isn't hidden. */
export async function visibleProfile(ctx: AppContext, id: string, viewerId: string | undefined): Promise<ProfileRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("Profile not found");
  const row = await ctx.db.one<ProfileRow>("SELECT * FROM routing_profiles WHERE id = $1 AND deleted_at IS NULL", [id]);
  if (!row) throw notFound("Profile not found");
  if (row.owner_id === viewerId) return row;
  if (row.visibility === "private" || row.hidden) throw notFound("Profile not found");
  return row;
}

export async function ownedProfile(db: Queryable, id: string, ownerId: string, lock = false): Promise<ProfileRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("Profile not found");
  const { rows } = await db.query<ProfileRow>(
    `SELECT * FROM routing_profiles WHERE id = $1 AND owner_id = $2 AND deleted_at IS NULL${lock ? " FOR UPDATE" : ""}`,
    [id, ownerId],
  );
  if (!rows[0]) throw notFound("Profile not found");
  return rows[0];
}

export async function updateProfile(
  ctx: AppContext,
  ownerId: string,
  id: string,
  input: { profile?: unknown; changelog?: string; visibility?: "private"; baseVersion?: number },
) {
  return ctx.db.tx(async (client) => {
    let row = await ownedProfile(client, id, ownerId, true);
    let version: VersionRow | null = null;
    if (input.profile !== undefined) {
      const profile = validateOrThrow(input.profile);
      if (profile.id !== row.client_id) throw badRequest(`The profile id can't change (expected "${row.client_id}")`);
      const result = await upsertProfileVersion(client, ownerId, profile, {
        expectedVersion: input.baseVersion ?? null,
        ...(input.changelog ? { changelog: input.changelog } : {}),
      });
      row = result.row;
      version = result.version;
    }
    if (input.visibility === "private" && row.visibility !== "private") {
      row = (
        await client.query<ProfileRow>(
          "UPDATE routing_profiles SET visibility = 'private', published_at = NULL, sync_seq = nextval('sync_seq'), updated_at = now() WHERE id = $1 RETURNING *",
          [row.id],
        )
      ).rows[0]!;
    }
    return serializeOwnProfile(row, version ?? (await latestVersion(client, row.id)));
  });
}

export async function deleteProfile(ctx: AppContext, ownerId: string, id: string): Promise<void> {
  await ctx.db.tx(async (client) => {
    const row = await ownedProfile(client, id, ownerId, true);
    // Soft delete so other devices learn about it through sync.
    await client.query(
      "UPDATE routing_profiles SET deleted_at = now(), visibility = 'private', published_at = NULL, sync_seq = nextval('sync_seq'), updated_at = now() WHERE id = $1",
      [row.id],
    );
  });
}

export async function listVersions(ctx: AppContext, id: string, viewerId: string | undefined) {
  const row = await visibleProfile(ctx, id, viewerId);
  const { rows } = await ctx.db.query<VersionRow>(
    "SELECT * FROM routing_profile_versions WHERE profile_id = $1 ORDER BY version_number DESC LIMIT 100",
    [row.id],
  );
  return rows.map((v) => ({
    version: v.version_number,
    schemaVersion: v.schema_version,
    changelog: v.changelog,
    createdAt: v.created_at.toISOString(),
    ...(row.owner_id === viewerId ? { profile: v.profile_json } : {}),
  }));
}

/**
 * Returns a copy of a published (or own) profile for the device to add to its
 * local configuration, and records the download. The copy is disabled until the
 * user turns it on, and carries an `upstream` reference for update checks.
 */
export async function importProfile(ctx: AppContext, id: string, viewerId: string | undefined) {
  const row = await visibleProfile(ctx, id, viewerId);
  const latest = await latestVersion(ctx.db.pool, row.id);
  if (!latest) throw notFound("Profile has no versions");
  if (row.owner_id !== viewerId) {
    await ctx.db.tx(async (client) => {
      const previous = viewerId
        ? await client.query("SELECT 1 FROM profile_downloads WHERE profile_id = $1 AND user_id = $2 LIMIT 1", [row.id, viewerId])
        : { rowCount: 0 };
      await client.query("INSERT INTO profile_downloads (profile_id, user_id, version_number) VALUES ($1, $2, $3)", [row.id, viewerId ?? null, latest.version_number]);
      if (!previous.rowCount) await client.query("UPDATE routing_profiles SET download_count = download_count + 1 WHERE id = $1", [row.id]);
    });
  }
  const copy: RoutingProfile = {
    ...latest.profile_json,
    enabled: false,
    metadata: {
      ...latest.profile_json.metadata,
      source: row.owner_id === viewerId ? latest.profile_json.metadata.source : "community",
      verified: row.verified,
      upstream: { communityProfileId: row.id, version: latest.version_number },
    },
  };
  return { profile: copy, version: latest.version_number };
}
