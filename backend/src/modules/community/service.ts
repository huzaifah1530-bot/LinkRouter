import type { RoutingProfile, Swap } from "@linkrouter/core";
import type { AppContext } from "../../context.js";
import { badRequest, conflict, forbidden, notFound } from "../../errors.js";
import { latestVersion, ownedProfile, validateOrThrow, visibleProfile, type ProfileRow } from "../profiles/service.js";

export type CommunitySort = "popular" | "recent" | "downloads" | "rating";

interface ListingRow extends ProfileRow {
  author_name: string;
  profile_json: RoutingProfile;
}

function swapSummary(swap: Swap, profile: RoutingProfile): string {
  const host = swap.domains?.[0] ?? profile.domains[0] ?? "";
  switch (swap.match.type) {
    case "path":
      return `${host}${swap.match.pattern}`;
    case "wildcard":
      return swap.match.pattern;
    case "exact":
      return swap.match.url;
    case "regex":
      return `${host} (pattern)`;
    case "domain":
      return `${host}/*`;
  }
}

export function serializeListing(row: ListingRow) {
  const p = row.profile_json;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    app: { scheme: p.app.scheme, symbol: p.app.symbol ?? null, color: p.app.color ?? null, iconURL: p.app.iconURL ?? null },
    domains: row.domains,
    patterns: p.swaps.filter((s) => s.enabled).slice(0, 12).map((s) => swapSummary(s, p)),
    contentTypes: p.metadata?.contentTypes ?? [],
    author: { id: row.owner_id, displayName: row.author_name },
    version: row.current_version,
    verified: row.verified,
    visibility: row.visibility,
    downloads: row.download_count,
    rating: { average: row.rating_count ? Math.round((row.rating_sum / row.rating_count) * 10) / 10 : null, count: row.rating_count },
    publishedAt: row.published_at?.toISOString() ?? null,
    updatedAt: row.updated_at.toISOString(),
  };
}

const ORDER: Record<CommunitySort, string> = {
  popular: "(p.download_count + p.rating_sum * 2) DESC, p.published_at DESC",
  recent: "p.updated_at DESC",
  downloads: "p.download_count DESC, p.published_at DESC",
  rating: "(CASE WHEN p.rating_count = 0 THEN 0 ELSE p.rating_sum::float / p.rating_count END) DESC, p.rating_count DESC",
};

function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export async function listPublicProfiles(
  ctx: AppContext,
  options: {
    sort: CommunitySort;
    category?: string;
    verified?: boolean;
    q?: string;
    applicationId?: string;
    domains?: string[];
    limit: number;
    offset: number;
  },
) {
  const { rows } = await ctx.db.query<ListingRow>(
    `SELECT p.*, u.display_name AS author_name, v.profile_json
     FROM routing_profiles p
     JOIN users u ON u.id = p.owner_id
     JOIN routing_profile_versions v ON v.profile_id = p.id AND v.version_number = p.current_version
     WHERE p.visibility = 'public' AND p.hidden = false AND p.deleted_at IS NULL
       AND ($1::text IS NULL OR p.category = $1)
       AND ($2::boolean IS NULL OR p.verified = $2)
       AND ($3::text IS NULL OR p.name ILIKE '%' || $3 || '%' OR p.description ILIKE '%' || $3 || '%' OR lower($3) = ANY(p.domains) OR p.scheme = lower($3))
       AND ($4::text IS NULL OR p.application_id = $4 OR p.domains && $5::text[])
     ORDER BY ${ORDER[options.sort]}
     LIMIT $6 OFFSET $7`,
    [
      options.category ?? null,
      options.verified ?? null,
      options.q ? escapeLike(options.q) : null,
      options.applicationId ?? null,
      options.domains ?? [],
      options.limit + 1,
      options.offset,
    ],
  );
  const hasMore = rows.length > options.limit;
  return {
    profiles: rows.slice(0, options.limit).map(serializeListing),
    nextOffset: hasMore ? options.offset + options.limit : null,
  };
}

export async function listCategories(ctx: AppContext) {
  const { rows } = await ctx.db.query<{ category: string; count: string }>(
    `SELECT COALESCE(category, 'Other') AS category, count(*)::text AS count FROM routing_profiles
     WHERE visibility = 'public' AND hidden = false AND deleted_at IS NULL GROUP BY 1 ORDER BY 1`,
  );
  return rows.map((r) => ({ category: r.category, count: Number(r.count) }));
}

export async function getCommunityProfile(ctx: AppContext, id: string, viewerId: string | undefined) {
  const row = await visibleProfile(ctx, id, viewerId);
  const author = await ctx.db.one<{ display_name: string; created_at: Date }>("SELECT display_name, created_at FROM users WHERE id = $1", [row.owner_id]);
  const latest = await latestVersion(ctx.db.pool, row.id);
  if (!latest) throw notFound("Profile has no versions");
  const p = latest.profile_json;
  const { rows: versions } = await ctx.db.query<{ version_number: number; changelog: string; created_at: Date }>(
    "SELECT version_number, changelog, created_at FROM routing_profile_versions WHERE profile_id = $1 ORDER BY version_number DESC LIMIT 50",
    [row.id],
  );
  const listing = serializeListing({ ...row, author_name: author?.display_name ?? "Unknown", profile_json: p });
  return {
    ...listing,
    author: { ...listing.author, memberSince: author?.created_at.toISOString() ?? null },
    requiredSchemes: [p.app.scheme, ...(p.app.extraSchemes ?? [])],
    converters: p.converters.map((c) => ({ id: c.id, name: c.name, description: c.description ?? "", contentTypes: c.contentTypes ?? [] })),
    usesJavaScript: p.converters.length > 0 || Boolean(p.shouldSwap) || p.swaps.some((s) => Boolean(s.shouldSwap)),
    compatibility: p.metadata?.limitations ?? [],
    evidence: p.metadata?.evidence ?? [],
    changelog: versions.map((v) => ({ version: v.version_number, changelog: v.changelog, date: v.created_at.toISOString() })),
    isOwner: row.owner_id === viewerId,
    // The full profile, so people can read every swap and converter before importing.
    profile: p,
  };
}

export async function publish(ctx: AppContext, ownerId: string, id: string, input: { visibility: "public" | "unlisted" }) {
  return ctx.db.tx(async (client) => {
    const row = await ownedProfile(client, id, ownerId, true);
    if (row.hidden) throw forbidden("This profile was hidden after reports and can't be published until it's reviewed");
    const latest = await latestVersion(client, row.id);
    if (!latest) throw badRequest("The profile has no versions");
    validateOrThrow(latest.profile_json);
    const updated = (
      await client.query<ProfileRow>(
        `UPDATE routing_profiles SET visibility = $2, published_at = COALESCE(published_at, now()), sync_seq = nextval('sync_seq'), updated_at = now()
         WHERE id = $1 RETURNING *`,
        [row.id, input.visibility],
      )
    ).rows[0]!;
    return { id: updated.id, visibility: updated.visibility, publishedAt: updated.published_at?.toISOString() ?? null };
  });
}

export async function unpublish(ctx: AppContext, ownerId: string, id: string) {
  const row = await ownedProfile(ctx.db.pool, id, ownerId);
  await ctx.db.query("UPDATE routing_profiles SET visibility = 'private', published_at = NULL, sync_seq = nextval('sync_seq'), updated_at = now() WHERE id = $1", [row.id]);
}

export async function report(ctx: AppContext, reporterId: string, id: string, input: { reason: string; description: string }) {
  const row = await visibleProfile(ctx, id, reporterId);
  if (row.owner_id === reporterId) throw badRequest("You can't report your own profile");
  try {
    await ctx.db.query("INSERT INTO profile_reports (profile_id, reporter_id, reason, description) VALUES ($1, $2, $3, $4)", [
      row.id,
      reporterId,
      input.reason,
      input.description,
    ]);
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw conflict("You've already reported this profile");
    throw error;
  }
  // Enough open reports hide the profile from Discover until an admin reviews it.
  const open = await ctx.db.one<{ n: string }>(
    "SELECT count(DISTINCT reporter_id)::text AS n FROM profile_reports WHERE profile_id = $1 AND status IN ('open', 'reviewing')",
    [row.id],
  );
  if (Number(open?.n ?? 0) >= ctx.config.COMMUNITY_AUTO_HIDE_REPORTS) {
    await ctx.db.query("UPDATE routing_profiles SET hidden = true, updated_at = now() WHERE id = $1", [row.id]);
  }
}

export async function upsertReview(ctx: AppContext, userId: string, id: string, input: { rating: number; review: string }) {
  const row = await visibleProfile(ctx, id, userId);
  if (row.owner_id === userId) throw badRequest("You can't review your own profile");
  return ctx.db.tx(async (client) => {
    await client.query(
      `INSERT INTO profile_reviews (profile_id, user_id, rating, review) VALUES ($1, $2, $3, $4)
       ON CONFLICT (profile_id, user_id) DO UPDATE SET rating = EXCLUDED.rating, review = EXCLUDED.review, updated_at = now()`,
      [row.id, userId, input.rating, input.review],
    );
    const agg = (
      await client.query<{ count: number; sum: number }>(
        "SELECT count(*)::int AS count, COALESCE(sum(rating), 0)::int AS sum FROM profile_reviews WHERE profile_id = $1",
        [row.id],
      )
    ).rows[0]!;
    await client.query("UPDATE routing_profiles SET rating_count = $2, rating_sum = $3 WHERE id = $1", [row.id, agg.count, agg.sum]);
    return { average: agg.count ? Math.round((agg.sum / agg.count) * 10) / 10 : null, count: agg.count };
  });
}

export async function listReviews(ctx: AppContext, id: string, viewerId: string | undefined, limit: number, offset: number) {
  const row = await visibleProfile(ctx, id, viewerId);
  const { rows } = await ctx.db.query<{ id: string; rating: number; review: string; created_at: Date; updated_at: Date; display_name: string; user_id: string }>(
    `SELECT r.id, r.rating, r.review, r.created_at, r.updated_at, r.user_id, u.display_name
     FROM profile_reviews r JOIN users u ON u.id = r.user_id
     WHERE r.profile_id = $1 ORDER BY r.updated_at DESC LIMIT $2 OFFSET $3`,
    [row.id, limit + 1, offset],
  );
  return {
    reviews: rows.slice(0, limit).map((r) => ({
      id: r.id,
      rating: r.rating,
      review: r.review,
      author: { id: r.user_id, displayName: r.display_name },
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    })),
    nextOffset: rows.length > limit ? offset + limit : null,
  };
}
