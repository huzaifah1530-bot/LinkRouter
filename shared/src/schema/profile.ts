/**
 * LinkRouter routing profile schema (schemaVersion 2).
 *
 * One profile describes one app: which website domains belong to it, which
 * "swaps" turn a website URL into an app deep link, optional JavaScript
 * converters, and what to do when a swap can't convert a link.
 *
 * The same schema is used for manual profiles, the built-in catalogue,
 * community profiles and AI-generated profiles.
 *
 * Forward compatibility: the top-level object keeps unknown keys, and any
 * app-specific or future data should go under `extensions`. Breaking changes
 * bump `schemaVersion` and add a migration in ./migrate.ts.
 */
import { z } from "zod";
import { normalizeDomainInput } from "../engine/domain.js";

export const CURRENT_SCHEMA_VERSION = 2 as const;

export const MAX_CODE_LENGTH = 64_000;
export const MAX_PATTERN_LENGTH = 2_000;
export const MAX_SWAPS = 200;
export const MAX_CONVERTERS = 100;
export const MAX_DOMAINS = 100;

export const IdSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "Use letters, numbers, dots, dashes or underscores");

export const SchemeSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9+.-]*$/, "A URL scheme starts with a letter and contains letters, numbers, + . or -")
  .transform((s) => s.toLowerCase());

/**
 * A website domain such as "youtube.com". `www.`, `m.` and `mobile.` versions
 * are included automatically. "*.example.com" matches every subdomain.
 * Users often paste full URLs, so a scheme and path are stripped.
 */
export const DomainSchema = z
  .string()
  .min(1)
  .max(253)
  .transform((value) => normalizeDomainInput(value))
  .refine((d) => /^(\*\.)?([a-z0-9-]+\.)*[a-z0-9-]+$/.test(d) && d.length > 0, "Not a valid domain");

export const CodeSchema = z.string().max(MAX_CODE_LENGTH);

export const MatchSchema = z.discriminatedUnion("type", [
  z.object({
    /** Path pattern on the profile's domains, e.g. "/watch?v={id}" or "/shorts/{id}". */
    type: z.literal("path"),
    pattern: z.string().min(1).max(MAX_PATTERN_LENGTH),
    caseSensitive: z.boolean().optional(),
  }),
  z.object({
    /** Full URL glob, e.g. "https://open.spotify.com/*". http and https are treated the same. */
    type: z.literal("wildcard"),
    pattern: z.string().min(1).max(MAX_PATTERN_LENGTH),
    caseSensitive: z.boolean().optional(),
  }),
  z.object({
    /** Regular expression tested against the full URL. Named groups become captures. */
    type: z.literal("regex"),
    pattern: z.string().min(1).max(MAX_PATTERN_LENGTH),
    flags: z.string().regex(/^[isu]*$/, "Only the i, s and u flags are allowed").optional(),
  }),
  z.object({
    /** Exact URL (ignores trailing slash and #fragment). */
    type: z.literal("exact"),
    url: z.string().min(1).max(MAX_PATTERN_LENGTH),
  }),
  z.object({
    /** Any URL on the domains. */
    type: z.literal("domain"),
  }),
]);

export const ConditionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("query"),
    name: z.string().min(1).max(200),
    op: z.enum(["exists", "absent", "equals", "notEquals", "matches"]),
    value: z.string().max(MAX_PATTERN_LENGTH).optional(),
  }),
  z.object({
    type: z.literal("path"),
    op: z.enum(["matches", "notMatches"]),
    value: z.string().min(1).max(MAX_PATTERN_LENGTH),
  }),
  z.object({
    type: z.literal("host"),
    op: z.enum(["equals", "notEquals"]),
    value: z.string().min(1).max(253),
  }),
]);

export const OutputSchema = z.discriminatedUnion("type", [
  z.object({
    /** No-code output, e.g. "youtube://watch?v={id}". */
    type: z.literal("template"),
    template: z.string().min(1).max(MAX_PATTERN_LENGTH),
  }),
  z.object({
    /** Runs a JavaScript converter from this profile. */
    type: z.literal("converter"),
    converterId: IdSchema,
  }),
]);

export const FallbackSchema = z.discriminatedUnion("type", [
  /** Try the next matching swap; stay in Safari if none is left. */
  z.object({ type: z.literal("next") }),
  /** Keep the original page in Safari (also covers "do not redirect"). */
  z.object({ type: z.literal("stay") }),
  /** Use a specific other swap from this profile. */
  z.object({ type: z.literal("swap"), swapId: IdSchema }),
  /** Open another web URL in Safari (template, e.g. an alternative front-end). */
  z.object({ type: z.literal("url"), template: z.string().min(1).max(MAX_PATTERN_LENGTH) }),
]);

export const TriggerSchema = z.enum(["default", "everyChange"]);

export const SwapSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(120),
  enabled: z.boolean().default(true),
  /** Limit this swap to some of the profile's domains, e.g. only "youtu.be". */
  domains: z.array(DomainSchema).max(MAX_DOMAINS).optional(),
  match: MatchSchema,
  conditions: z.array(ConditionSchema).max(20).default([]),
  output: OutputSchema,
  /** Higher runs first. Ties are broken by specificity (or list order in manual ordering). */
  priority: z.number().int().min(-1000).max(1000).default(0),
  /** "default": swap when you arrive at this swap from anywhere else. "everyChange": swap whenever the URL changes. */
  trigger: TriggerSchema.default("default"),
  /** Optional JS `function shouldSwap(to, from, ctx)` overriding the trigger. */
  shouldSwap: CodeSchema.optional(),
  fallback: FallbackSchema.optional(),
  notes: z.string().max(2000).optional(),
});

export const ConverterSchema = z.object({
  id: IdSchema,
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  language: z.literal("javascript").default("javascript"),
  /** Must define `function convert(url, ctx)` returning a URL string or null. */
  code: CodeSchema.min(1),
  enabled: z.boolean().default(true),
  contentTypes: z.array(z.string().max(60)).max(30).optional(),
  examples: z
    .array(z.object({ input: z.string().max(MAX_PATTERN_LENGTH), output: z.string().max(MAX_PATTERN_LENGTH).nullable() }))
    .max(20)
    .optional(),
});

export const AppSchema = z.object({
  /** Primary URL scheme. This is how LinkRouter identifies the app. */
  scheme: SchemeSchema,
  extraSchemes: z.array(SchemeSchema).max(10).default([]),
  /** Informational only. Never treated as proof the app can receive Universal Links. */
  bundleIdentifier: z.string().max(255).optional(),
  iconURL: z.string().max(200_000).optional(),
  symbol: z.string().max(80).optional(),
  color: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/)
    .optional(),
  category: z.string().max(60).optional(),
});

export const EvidenceSchema = z.object({
  claim: z.string().max(500),
  source: z.enum(["documentation", "catalogue", "community", "ai", "user", "tested"]),
  url: z.string().max(2000).optional(),
});

export const MetadataSchema = z.looseObject({
  author: z.string().max(120).optional(),
  version: z.number().int().min(1).default(1),
  /** True only when a LinkRouter maintainer (or the user, by testing on device) confirmed the profile works. */
  verified: z.boolean().default(false),
  source: z.enum(["manual", "catalogue", "community", "ai", "import"]).default("manual"),
  catalogueId: z.string().max(100).optional(),
  upstream: z
    .object({
      communityProfileId: z.string().max(100),
      version: z.number().int().min(1),
    })
    .optional(),
  createdAt: z.string().max(40).optional(),
  updatedAt: z.string().max(40).optional(),
  changelog: z.string().max(5000).optional(),
  contentTypes: z.array(z.string().max(60)).max(30).optional(),
  explanation: z.string().max(10_000).optional(),
  limitations: z.array(z.string().max(500)).max(30).optional(),
  evidence: z.array(EvidenceSchema).max(30).optional(),
});

export const ProfileSchema = z.looseObject({
  schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
  id: IdSchema,
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  enabled: z.boolean().default(true),
  app: AppSchema,
  domains: z.array(DomainSchema).min(1).max(MAX_DOMAINS),
  swaps: z.array(SwapSchema).max(MAX_SWAPS),
  converters: z.array(ConverterSchema).max(MAX_CONVERTERS).default([]),
  /** "specificity": most specific swap wins. "manual": list order wins (set when the user reorders swaps). */
  ordering: z.enum(["specificity", "manual"]).default("specificity"),
  /** Optional profile-wide JS `function shouldSwap(to, from, ctx)`. */
  shouldSwap: CodeSchema.optional(),
  /** Used when a swap has no fallback of its own. When absent, the global default fallback applies. */
  fallback: FallbackSchema.optional(),
  metadata: MetadataSchema.default({ version: 1, verified: false, source: "manual" }),
  /** Free-form data for future features and third-party tools. */
  extensions: z.record(z.string(), z.unknown()).optional(),
});

export type Match = z.infer<typeof MatchSchema>;
export type Condition = z.infer<typeof ConditionSchema>;
export type Output = z.infer<typeof OutputSchema>;
export type Fallback = z.infer<typeof FallbackSchema>;
export type Trigger = z.infer<typeof TriggerSchema>;
export type Swap = z.infer<typeof SwapSchema>;
export type Converter = z.infer<typeof ConverterSchema>;
export type AppInfo = z.infer<typeof AppSchema>;
export type Evidence = z.infer<typeof EvidenceSchema>;
export type ProfileMetadata = z.infer<typeof MetadataSchema>;
export type RoutingProfile = z.infer<typeof ProfileSchema>;
/** Profile as written by a person or AI, before defaults are applied. */
export type RoutingProfileInput = z.input<typeof ProfileSchema>;

// ---------------------------------------------------------------------------
// Shared configuration (App Group file read by the Safari extension)
// ---------------------------------------------------------------------------

export const AfterSwapSchema = z.enum(["auto", "back", "close", "stay"]);

export const GlobalSettingsSchema = z.looseObject({
  /** Used when a profile has no fallback of its own. */
  defaultFallback: FallbackSchema.default({ type: "next" }),
  /** What happens to the Safari tab after the app opens. "auto": go back if possible, otherwise close. */
  afterSwap: AfterSwapSchema.default("auto"),
  /** Default trigger for swaps that use "default". */
  defaultTrigger: TriggerSchema.default("default"),
  /** After you cancel "Open in app?", leave that tab alone until you leave the site. */
  respectDecline: z.boolean().default(true),
  /** Milliseconds a converter may run before it's stopped. */
  converterTimeoutMs: z.number().int().min(10).max(2000).default(100),
});

export const SharedConfigurationSchema = z.looseObject({
  formatVersion: z.literal(1),
  /** Increases on every save. The extension reloads when it changes. */
  version: z.number().int().min(0),
  updatedAt: z.string(),
  enabled: z.boolean().default(true),
  settings: GlobalSettingsSchema.default({
    defaultFallback: { type: "next" },
    afterSwap: "auto",
    defaultTrigger: "default",
    respectDecline: true,
    converterTimeoutMs: 100,
  }),
  profiles: z.array(z.unknown()).default([]),
});

export type AfterSwap = z.infer<typeof AfterSwapSchema>;
export type GlobalSettings = z.infer<typeof GlobalSettingsSchema>;
export interface SharedConfiguration {
  formatVersion: 1;
  version: number;
  updatedAt: string;
  enabled: boolean;
  settings: GlobalSettings;
  profiles: RoutingProfile[];
}

export const DEFAULT_SETTINGS: GlobalSettings = GlobalSettingsSchema.parse({});

/** Export/import bundle containing several profiles. */
export const BundleSchema = z.looseObject({
  format: z.literal("linkrouter.bundle"),
  formatVersion: z.literal(1),
  exportedAt: z.string().optional(),
  profiles: z.array(z.unknown()),
  settings: z.unknown().optional(),
});
