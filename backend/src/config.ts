import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0", "yes", "no"])
  .transform((v) => v === "true" || v === "1" || v === "yes");

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DATABASE_SSL: bool.default(false),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  REQUIRE_HTTPS: bool.default(false),
  TRUST_PROXY: z.string().default("false"),
  CORS_ORIGINS: z.string().default(""),
  AUTO_MIGRATE: bool.default(true),
  SEED_CATALOGUE: bool.default(true),

  AI_PROVIDER: z.enum(["none", "openai", "anthropic"]).default("none"),
  AI_API_KEY: z.string().default(""),
  AI_MODEL: z.string().default(""),
  AI_BASE_URL: z.string().default(""),
  AI_TIMEOUT_MS: z.coerce.number().int().min(5_000).max(300_000).default(90_000),
  AI_RATE_LIMIT_PER_HOUR: z.coerce.number().int().min(0).max(10_000).default(20),
  AI_RATE_LIMIT_PER_DAY: z.coerce.number().int().min(0).max(100_000).default(100),

  MAIL_PROVIDER: z.enum(["log", "resend"]).default("log"),
  MAIL_FROM: z.string().default("LinkRouter <no-reply@linkrouter.app>"),
  RESEND_API_KEY: z.string().default(""),
  PASSWORD_RESET_URL: z.string().default("linkrouter://reset-password?token={token}"),

  COMMUNITY_AUTO_HIDE_REPORTS: z.coerce.number().int().min(1).max(1000).default(5),
});

export type Config = z.infer<typeof EnvSchema> & { trustProxy: boolean | number | string; corsOrigins: string[] };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid configuration:\n${lines.join("\n")}`);
  }
  const c = parsed.data;
  // OpenAI-compatible servers on a private network may not need a key; Anthropic always does.
  if (c.AI_PROVIDER === "anthropic" && !c.AI_API_KEY) throw new Error("AI_API_KEY is required when AI_PROVIDER=anthropic");
  if (c.AI_PROVIDER === "openai" && !c.AI_API_KEY && !c.AI_BASE_URL) throw new Error("AI_API_KEY is required for the OpenAI API");
  if (c.AI_PROVIDER !== "none" && !c.AI_MODEL) throw new Error("AI_MODEL is required when AI_PROVIDER is set");
  if (c.MAIL_PROVIDER === "resend" && !c.RESEND_API_KEY) throw new Error("RESEND_API_KEY is required when MAIL_PROVIDER=resend");
  let trustProxy: boolean | number | string = c.TRUST_PROXY;
  if (c.TRUST_PROXY === "true") trustProxy = true;
  else if (c.TRUST_PROXY === "false") trustProxy = false;
  else if (/^\d+$/.test(c.TRUST_PROXY)) trustProxy = Number(c.TRUST_PROXY);
  return {
    ...c,
    trustProxy,
    corsOrigins: c.CORS_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
  };
}
