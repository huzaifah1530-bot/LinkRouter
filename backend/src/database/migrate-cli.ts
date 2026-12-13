import { loadConfig } from "../config.js";
import { createDatabase } from "./pool.js";
import { migrate } from "./migrate.js";

const config = loadConfig();
const db = createDatabase(config);
try {
  const applied = await migrate(db);
  console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date");
} finally {
  await db.close();
}
