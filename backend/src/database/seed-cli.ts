import { loadConfig } from "../config.js";
import { createDatabase } from "./pool.js";
import { migrate } from "./migrate.js";
import { seedCatalogue } from "./seed.js";

const config = loadConfig();
const db = createDatabase(config);
try {
  await migrate(db);
  const count = await seedCatalogue(db);
  console.log(`Seeded ${count} catalogue apps`);
} finally {
  await db.close();
}
