/**
 * Prompts for AI-assisted profile creation. Shared by the backend generator
 * and the app's "Copy prompt for another AI" button, so both describe the
 * exact same format.
 */
import { z } from "zod";
import { EvidenceSchema, ProfileSchema } from "../schema/profile.js";

export const AIGenerationResultSchema = z.object({
  profile: z.unknown(),
  explanation: z.string().max(10_000).default(""),
  limitations: z.array(z.string().max(500)).max(30).default([]),
  missingInformation: z.array(z.string().max(500)).max(30).default([]),
  evidence: z.array(EvidenceSchema).max(30).default([]),
  testUrls: z
    .array(z.object({ input: z.string().max(2000), expected: z.string().max(2000).nullable() }))
    .max(20)
    .default([]),
});
export type AIGenerationResult = z.infer<typeof AIGenerationResultSchema>;

let cachedSchema: string | null = null;
/** JSON Schema of a routing profile (input form, defaults optional). */
export function profileJSONSchema(): string {
  if (cachedSchema) return cachedSchema;
  const schema = z.toJSONSchema(ProfileSchema, { io: "input", unrepresentable: "any" });
  cachedSchema = JSON.stringify(schema, null, 2);
  return cachedSchema;
}

const EXAMPLE_PROFILE = {
  schemaVersion: 2,
  id: "spotify",
  name: "Spotify",
  description: "Opens Spotify web links in the Spotify app.",
  enabled: true,
  app: { scheme: "spotify", extraSchemes: [], bundleIdentifier: "com.spotify.client", symbol: "music.note", color: "#1DB954", category: "Music" },
  domains: ["open.spotify.com"],
  swaps: [
    {
      id: "content",
      name: "Tracks, albums, artists, playlists, episodes, shows",
      match: { type: "path", pattern: "/{type}/{id}" },
      conditions: [{ type: "path", op: "matches", value: "^/(track|album|artist|playlist|episode|show)/" }],
      output: { type: "template", template: "spotify:{type}:{id}" },
    },
    {
      id: "intl-content",
      name: "Localised links (/intl-xx/track/...)",
      match: { type: "path", pattern: "/{locale}/{type}/{id}" },
      conditions: [{ type: "path", op: "matches", value: "^/intl-[a-z-]+/(track|album|artist|playlist|episode|show)/" }],
      output: { type: "converter", converterId: "intl" },
    },
  ],
  converters: [
    {
      id: "intl",
      name: "Strip locale prefix",
      language: "javascript",
      code: "function convert(url, ctx) {\n  const parts = new URL(url).pathname.split('/').filter(Boolean);\n  const [, type, id] = parts;\n  if (!type || !id) return null;\n  return 'spotify:' + type + ':' + id;\n}",
      examples: [{ input: "https://open.spotify.com/intl-de/track/abc", output: "spotify:track:abc" }],
    },
  ],
  fallback: { type: "next" },
  metadata: { author: "you", version: 1, verified: false, source: "ai", contentTypes: ["track", "album", "artist", "playlist", "episode", "show"] },
};

const RULES = `
HOW LINKROUTER WORKS
- LinkRouter is an iOS app plus a Safari Web Extension. When Safari navigates to a web URL, the extension
  checks the user's routing profiles locally (no network) and, if a swap matches, sends Safari to the app's
  custom URL scheme (e.g. "spotify:track:123"). iOS then asks "Open in Spotify?".
- One profile = one app. The app is identified by its URL scheme (app.scheme).
- A profile lists the website domains that belong to the app ("domains"). "youtube.com" automatically covers
  www., m. and mobile. subdomains. "*.example.com" covers every subdomain. Add short-link domains (e.g. youtu.be) too.
- "swaps" turn a matching web URL into an app URL. The most specific matching swap wins (unless priority is set).

SWAP MATCHING ("match")
- {"type":"path","pattern":"/watch?v={id}"}  (preferred) path on the profile's domains.
    {name} = one path segment, {name*} = rest of the path, * = anything (captured as {1}, {2}...).
    Query parameters match by name in any order; extra parameters are allowed.
    In the query: key={name} (required capture), key={name?} (optional), key=* (must exist), key=value (literal), key (must exist).
- {"type":"wildcard","pattern":"https://open.spotify.com/*"} full-URL glob. http and https are treated the same.
- {"type":"regex","pattern":"^https://example\\\\.com/(?<id>\\\\d+)","flags":"i"} named groups become captures. Flags: i, s, u.
- {"type":"exact","url":"https://example.com/page"}
- {"type":"domain"} any URL on the domains.
- "domains" on a swap limits it to some of the profile's domains (e.g. only "youtu.be").
- "conditions": extra checks. {"type":"query","name":"v","op":"exists|absent|equals|notEquals|matches","value":"..."},
  {"type":"path","op":"matches|notMatches","value":"<regex on the decoded path>"}, {"type":"host","op":"equals|notEquals","value":"..."}.

SWAP OUTPUT ("output")
- Prefer templates: {"type":"template","template":"youtube://watch?v={id}"}.
  Variables: any capture, {query.NAME}, {url}, {host}, {path} (no leading /), {pathname}, {query} (no ?), {search} (with ?),
  {fragment}, {hash}, {pathAndQuery}. Filters: {url|encode}, {x|decode}, {x|lower}, {x|upper}, {x|trim}. Literal braces: {{ }}.
- Use a JavaScript converter only when a template can't express the conversion:
  {"type":"converter","converterId":"<id of an entry in converters>"}.

JAVASCRIPT CONVERTERS
- Code must define: function convert(url, ctx) { ... } returning the destination URL string, or null when it can't convert.
  url is the original URL string. ctx = { captures, swapId, swapName, profileId, from }.
- Runs synchronously in a sandbox with a ~100 ms limit. Available: standard JavaScript, URL, URLSearchParams,
  encodeURIComponent/decodeURIComponent, console.log. NOT available: fetch, XMLHttpRequest, timers, DOM, modules, storage.
  No network access, so converters can't resolve short links. Short-link domains only work if the ID is in the URL.
- Keep the code small, readable and deterministic.

OPTIONAL shouldSwap (rarely needed)
- function shouldSwap(to, from, ctx) returning true/false, on a swap or the profile.
  to = {url, swapId, captures}; from = same shape or null; ctx = {sameSite, sameSwap, samePage, navigationType}.
  Default rule without it: swap when arriving from anywhere else, not while staying on the same swap.

DESTINATIONS AND SECURITY
- Every destination must use app.scheme or one of app.extraSchemes. http/https destinations are rejected
  (Universal Links don't fire from redirects). javascript:, data:, file:, blob:, about:, itms-services: are always rejected.
- Use only URL schemes the app really registers. If you are not certain a scheme or deep-link format exists,
  say so in "limitations"/"missingInformation" and in "evidence" use source "ai". Never present guesses as facts.
- Preserve useful query values (timestamps, playlist ids) when the app's deep-link format supports them.

FALLBACK
- "fallback": {"type":"next"} (try the next matching swap, default), {"type":"stay"} (keep the page in Safari),
  {"type":"swap","swapId":"..."}, {"type":"url","template":"https://..."} (open another web page).

IDS
- Ids use letters, numbers, ".", "-" and "_". Use the app name for the profile id (e.g. "soundcloud").
- metadata.verified must be false. metadata.source should be "ai".
`.trim();

const OUTPUT_FORMAT = `
OUTPUT FORMAT
Return ONE JSON object and nothing else (no Markdown):
{
  "profile": <routing profile, schemaVersion 2>,
  "explanation": "<plain-language summary of what each swap does>",
  "limitations": ["<links or content types this won't handle>"],
  "missingInformation": ["<facts you couldn't confirm, e.g. the exact deep-link format>"],
  "evidence": [{"claim": "<e.g. SoundCloud registers the soundcloud:// scheme>", "source": "documentation|catalogue|community|ai", "url": "<optional>"}],
  "testUrls": [{"input": "<web URL>", "expected": "<app URL or null>"}]
}
`.trim();

export function generationSystemPrompt(): string {
  return [
    "You create routing profiles for LinkRouter. Follow the format exactly. Be honest about uncertainty.",
    RULES,
    "PROFILE JSON SCHEMA",
    profileJSONSchema(),
    "EXAMPLE PROFILE",
    JSON.stringify(EXAMPLE_PROFILE, null, 2),
    OUTPUT_FORMAT,
  ].join("\n\n");
}

export interface KnownAppFacts {
  name: string;
  schemes: string[];
  domains: string[];
  deepLinks?: Array<{ name: string; example: string }>;
  notes?: string;
}

export function generationUserPrompt(description: string, facts: KnownAppFacts[] = [], existingProfile?: unknown): string {
  const parts = [`USER REQUEST\n${description.trim()}`];
  if (facts.length > 0) {
    parts.push(
      "KNOWN FACTS FROM THE LINKROUTER CATALOGUE (treat as more reliable than your memory; cite source \"catalogue\")\n" +
        JSON.stringify(facts, null, 2),
    );
  }
  if (existingProfile !== undefined) {
    parts.push("EXISTING PROFILE TO MODIFY (keep ids stable unless the user asks otherwise)\n" + JSON.stringify(existingProfile, null, 2));
  }
  return parts.join("\n\n");
}

export function explainSystemPrompt(): string {
  return [
    "You explain LinkRouter routing profiles to people who don't program. Use short, plain sentences.",
    "Describe which links each swap catches, what app URL it produces (with an example), and any risks or gaps.",
    'Return JSON: {"explanation": "...", "swaps": [{"swapId": "...", "summary": "...", "example": {"input": "...", "output": "..."}}], "concerns": ["..."]}',
    RULES,
  ].join("\n\n");
}

/**
 * The full prompt the app copies for external assistants (ChatGPT, Claude, etc.).
 * Self-contained: the other assistant doesn't need any other context.
 */
export function externalAssistantPrompt(description?: string): string {
  return [
    "I use LinkRouter, an iOS app that opens website links in the matching app. Please write a LinkRouter routing profile for me.",
    description && description.trim() ? `WHAT I WANT\n${description.trim()}` : "WHAT I WANT\n<describe the app and which links should open in it>",
    RULES,
    "PROFILE JSON SCHEMA",
    profileJSONSchema(),
    "EXAMPLE PROFILE",
    JSON.stringify(EXAMPLE_PROFILE, null, 2),
    OUTPUT_FORMAT,
    "I will paste your JSON into LinkRouter's Import screen, which validates it before anything runs.",
  ].join("\n\n");
}
