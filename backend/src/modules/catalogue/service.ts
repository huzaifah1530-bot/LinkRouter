import type { AppContext } from "../../context.js";
import { notFound } from "../../errors.js";

export interface CatalogueRow {
  id: string;
  name: string;
  bundle_identifier: string | null;
  icon_url: string | null;
  description: string;
  category: string;
  supported_domains: string[];
  known_schemes: string[];
  symbol: string | null;
  color: string | null;
  deep_links: unknown;
  compatibility: unknown;
  evidence: unknown;
  default_profile: unknown;
  created_at: Date;
  updated_at: Date;
}

export function serializeCatalogueApp(row: CatalogueRow, full = false) {
  return {
    id: row.id,
    name: row.name,
    bundleIdentifier: row.bundle_identifier,
    iconURL: row.icon_url,
    description: row.description,
    category: row.category,
    domains: row.supported_domains,
    schemes: row.known_schemes,
    symbol: row.symbol,
    color: row.color,
    updatedAt: row.updated_at.toISOString(),
    ...(full
      ? { deepLinks: row.deep_links, compatibility: row.compatibility, evidence: row.evidence, defaultProfile: row.default_profile }
      : {}),
  };
}

export async function listApps(ctx: AppContext, filter: { q?: string; category?: string }) {
  const { rows } = await ctx.db.query<CatalogueRow>(
    `SELECT * FROM application_catalogue
     WHERE ($1::text IS NULL OR name ILIKE '%' || $1 || '%' OR $1 = ANY(supported_domains) OR $1 = ANY(known_schemes))
       AND ($2::text IS NULL OR category = $2)
     ORDER BY name`,
    [filter.q ?? null, filter.category ?? null],
  );
  return rows.map((r) => serializeCatalogueApp(r));
}

export async function getApp(ctx: AppContext, id: string): Promise<CatalogueRow> {
  const row = await ctx.db.one<CatalogueRow>("SELECT * FROM application_catalogue WHERE id = $1", [id]);
  if (!row) throw notFound("App not found");
  return row;
}

/** Catalogue facts handed to the AI generator: entries whose name, domain or scheme appears in the request. */
export async function findFacts(ctx: AppContext, text: string, limit = 3) {
  const lowered = text.toLowerCase();
  const domains = [...lowered.matchAll(/([a-z0-9-]+(?:\.[a-z0-9-]+)+)/g)].map((m) => m[1]!.replace(/^www\./, ""));
  const words = [...new Set(lowered.split(/[^a-z0-9]+/).filter((w) => w.length >= 3))].slice(0, 40);
  const { rows } = await ctx.db.query<CatalogueRow>(
    `SELECT * FROM application_catalogue
     WHERE supported_domains && $1::text[]
        OR lower(name) = ANY($2::text[])
        OR known_schemes && $2::text[]
        OR id = ANY($2::text[])
     LIMIT $3`,
    [domains, words, limit],
  );
  return rows.map((r) => ({
    name: r.name,
    schemes: r.known_schemes,
    domains: r.supported_domains,
    deepLinks: Array.isArray(r.deep_links) ? (r.deep_links as Array<{ name: string; example: string }>) : [],
    notes: Array.isArray(r.compatibility) ? (r.compatibility as string[]).join(" ") : "",
  }));
}

export async function isKnownScheme(ctx: AppContext, scheme: string): Promise<boolean> {
  const row = await ctx.db.one("SELECT 1 FROM application_catalogue WHERE $1 = ANY(known_schemes) LIMIT 1", [scheme]);
  return row !== null;
}
