import { CATALOGUE, validateProfile } from "@linkrouter/core";
import type { Database } from "./pool.js";
import { logger } from "../logger.js";

/** Upserts the built-in catalogue (same data the iOS app ships with). */
export async function seedCatalogue(db: Database): Promise<number> {
  let count = 0;
  await db.tx(async (client) => {
    for (const app of CATALOGUE) {
      const result = validateProfile(app.defaultProfile);
      if (!result.ok) {
        logger.warn("Skipping invalid catalogue profile", { id: app.id, errors: result.errors });
        continue;
      }
      await client.query(
        `INSERT INTO application_catalogue
           (id, name, bundle_identifier, icon_url, description, category, supported_domains, known_schemes,
            symbol, color, deep_links, compatibility, evidence, default_profile)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name, bundle_identifier = EXCLUDED.bundle_identifier, icon_url = EXCLUDED.icon_url,
           description = EXCLUDED.description, category = EXCLUDED.category, supported_domains = EXCLUDED.supported_domains,
           known_schemes = EXCLUDED.known_schemes, symbol = EXCLUDED.symbol, color = EXCLUDED.color,
           deep_links = EXCLUDED.deep_links, compatibility = EXCLUDED.compatibility, evidence = EXCLUDED.evidence,
           default_profile = EXCLUDED.default_profile, updated_at = now()`,
        [
          app.id,
          app.name,
          app.bundleIdentifier ?? null,
          app.iconURL ?? null,
          app.description,
          app.category,
          app.domains,
          [app.scheme, ...app.extraSchemes],
          app.symbol,
          app.color,
          JSON.stringify(app.deepLinks),
          JSON.stringify(app.compatibility),
          JSON.stringify(app.evidence),
          JSON.stringify(result.profile),
        ],
      );
      count++;
    }
  });
  return count;
}
