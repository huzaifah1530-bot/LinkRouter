import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import type { AppContext } from "./context.js";
import { migrate } from "./database/migrate.js";
import { createDatabase } from "./database/pool.js";
import { seedCatalogue } from "./database/seed.js";
import { logger } from "./logger.js";
import { createAIProvider } from "./modules/ai/providers.js";
import { createMailer } from "./services/mailer.js";

const config = loadConfig();
const db = createDatabase(config);
const ctx: AppContext = { config, db, mailer: createMailer(config), ai: createAIProvider(config) };

if (config.AUTO_MIGRATE) await migrate(db);
if (config.SEED_CATALOGUE) {
  const count = await seedCatalogue(db);
  logger.info("Catalogue seeded", { apps: count });
}

const server = createApp(ctx).listen(config.PORT, () => {
  logger.info("LinkRouter API listening", { port: config.PORT, ai: ctx.ai.name, env: config.NODE_ENV });
});

function shutdown(signal: string) {
  logger.info("Shutting down", { signal });
  server.close(() => {
    void db.close().then(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
