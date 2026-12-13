import type { Config } from "./config.js";
import type { Database } from "./database/pool.js";
import type { AIProvider } from "./modules/ai/providers.js";
import type { Mailer } from "./services/mailer.js";

/** Dependencies shared by every module. Created once in server.ts. */
export interface AppContext {
  config: Config;
  db: Database;
  mailer: Mailer;
  ai: AIProvider;
}

export interface AuthUser {
  id: string;
  role: "user" | "admin";
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}
