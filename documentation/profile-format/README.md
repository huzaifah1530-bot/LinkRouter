# Routing profile format (schemaVersion 2)

One profile describes one app. The same format is used for profiles you make by hand, the built-in catalogue, community profiles and AI-generated profiles.

The source of truth is [`shared/src/schema/profile.ts`](../../shared/src/schema/profile.ts). The iOS app, the Safari extension's native handler and the backend all validate with that code.

## Example

```json
{
  "schemaVersion": 2,
  "id": "youtube",
  "name": "YouTube",
  "app": { "scheme": "youtube", "extraSchemes": ["vnd.youtube"], "symbol": "play.rectangle.fill", "color": "#FF0000" },
  "domains": ["youtube.com", "youtu.be"],
  "swaps": [
    {
      "id": "watch",
      "name": "Videos",
      "match": { "type": "path", "pattern": "/watch?v={id}" },
      "output": { "type": "template", "template": "youtube://www.youtube.com/watch?v={id}" }
    },
    {
      "id": "short-link",
      "name": "youtu.be links",
      "domains": ["youtu.be"],
      "match": { "type": "path", "pattern": "/{id}" },
      "output": { "type": "template", "template": "youtube://www.youtube.com/watch?v={id}" }
    }
  ],
  "fallback": { "type": "next" },
  "metadata": { "author": "LinkRouter", "version": 1, "verified": false, "source": "catalogue" }
}
```

## Top-level fields

| Field | Required | Notes |
|---|---|---|
| `schemaVersion` | yes | `2`. Older versions are migrated on import. |
| `id` | yes | Letters, numbers, `.`, `-`, `_`. Unique within your apps. Used by sync. |
| `name` | yes | Shown in the app. |
| `description` | no | |
| `enabled` | no (`true`) | |
| `app.scheme` | yes | The app's URL scheme. This is how LinkRouter identifies the app. |
| `app.extraSchemes` | no | Other schemes the app registers. Destinations may use any of these. |
| `app.bundleIdentifier` | no | Informational only. Never treated as proof of Universal Link ownership. |
| `app.symbol`, `app.color`, `app.iconURL`, `app.category` | no | Display. |
| `domains` | yes | Website domains. `youtube.com` covers `www.`, `m.` and `mobile.`. `*.example.com` covers every subdomain. |
| `swaps` | yes | URL rules, see below. |
| `converters` | no | JavaScript converters, see below. |
| `ordering` | no (`specificity`) | `specificity`: most specific swap wins. `manual`: list order wins (set when you reorder swaps). |
| `shouldSwap` | no | JavaScript deciding whether any swap of this app opens it. |
| `fallback` | no | Used when a swap has no fallback. When absent, the global default applies. |
| `metadata` | no | `author`, `version`, `verified`, `source`, `catalogueId`, `upstream`, `createdAt`, `updatedAt`, `changelog`, `contentTypes`, `explanation`, `limitations`, `evidence`. |
| `extensions` | no | Free-form object for future features and third-party tools. Unknown top-level keys are also kept by the engine. |

## Swaps

| Field | Notes |
|---|---|
| `id`, `name` | Required. |
| `enabled` | Default `true`. |
| `domains` | Limit this swap to some of the profile's domains. |
| `match` | What it catches. |
| `conditions` | Extra checks; all must pass. |
| `output` | What it opens. |
| `priority` | `-1000…1000`, default `0`. Higher is checked first. |
| `trigger` | `default` or `everyChange`. |
| `shouldSwap` | JavaScript override for the trigger. |
| `fallback` | What to do when this swap can't convert. |

### Match types

| Type | Example | Matches against |
|---|---|---|
| `path` | `/watch?v={id}` | Path and query on the profile's (or swap's) domains |
| `wildcard` | `https://open.spotify.com/*` | Full URL; http and https are treated the same |
| `regex` | `^https://example\.com/(?<id>\d+)` with `flags` `i`/`s`/`u` | Full URL; named groups become captures |
| `exact` | `https://example.com/page` | Full URL, ignoring trailing slash and `#fragment` |
| `domain` | – | Any URL on the domains |

Path pattern syntax:

- `{name}` captures one path segment.
- `{name*}` captures the rest of the path, slashes included.
- `*` matches anything and is captured as `{1}`, `{2}`, …
- After `?`: `key={name}` (required capture), `key={name?}` (optional), `key=*` (must exist), `key=value` (literal), `key` (must exist). Parameters match by name in any order, and extra parameters are allowed.
- Trailing slashes and the `#fragment` are ignored. Matching is case-insensitive unless `caseSensitive` is `true` (captured values keep their case).

### Conditions

```json
{ "type": "query", "name": "v", "op": "exists" }
{ "type": "query", "name": "list", "op": "matches", "value": "^PL" }
{ "type": "path", "op": "notMatches", "value": "^/(embed|signin)" }
{ "type": "host", "op": "equals", "value": "music.example.com" }
```

Query operators: `exists`, `absent`, `equals`, `notEquals`, `matches`. Path: `matches`, `notMatches` (regex on the decoded path). Host: `equals`, `notEquals`.

### Ordering

Swaps are sorted by `priority` (high first), then by the profile's position in your app list, then by specificity (or list order when `ordering` is `manual`), then by list order. Specificity favours literal path text, query constraints and conditions, and ranks wildcards and "any page" last. Sorting is deterministic.

### Output

- Template: `{ "type": "template", "template": "spotify:{type}:{id}" }`
- Converter: `{ "type": "converter", "converterId": "intl" }`

Template variables: any capture, `{query.NAME}`, `{url}`, `{host}`, `{path}` (no leading `/`), `{pathname}`, `{query}` (no `?`), `{search}` (with `?`), `{fragment}`, `{hash}`, `{pathAndQuery}`, `{origin}`, `{scheme}`, `{port}`. Filters: `|encode`, `|decode`, `|lower`, `|upper`, `|trim` (e.g. `{url|encode}`). Write `{{` and `}}` for literal braces.

### When a swap fires (trigger)

The default copies how iOS treats app links:

- Arriving from another site, a typed URL or another app opens the app.
- Moving to a different swap on the same site (home → video) opens the app.
- Staying on the same swap (autoplay to the next video, timestamp changes) doesn't.
- Reloading or going back/forward never re-opens the app.

`everyChange` opens the app whenever the page (path or query) changes. A `shouldSwap` function overrides both:

```js
function shouldSwap(to, from, ctx) {
  // to/from: { url, swapId, captures }; from is null when you arrived from elsewhere
  // ctx: { sameSite, sameSwap, samePage, navigationType }
  return !ctx.sameSwap || to.captures.id !== from?.captures.id;
}
```

`navigationType` is one of `link`, `unknown` (no referrer), `reload`, `history`, `inPage`. "Pause on this site", a cancelled prompt and the loop guard always win over `shouldSwap`.

### Fallback

| Type | Meaning |
|---|---|
| `next` | Try the next matching swap; stay in Safari if none is left (default). |
| `stay` | Keep the page in Safari (covers "keep original URL" and "don't redirect"). |
| `swap` | Use another swap by `swapId`. |
| `url` | Open another web page (template, http/https only). LinkRouter lets that page load once, so it can't loop. |

## Converters

```json
{
  "id": "intl",
  "name": "Strip locale prefix",
  "language": "javascript",
  "code": "function convert(url, ctx) { const [, type, id] = new URL(url).pathname.split('/').filter(Boolean); return type && id ? 'spotify:' + type + ':' + id : null; }",
  "examples": [{ "input": "https://open.spotify.com/intl-de/track/abc", "output": "spotify:track:abc" }]
}
```

- Define `function convert(url, ctx)`. Other names work if the code defines exactly one function first (for migrated profiles).
- `ctx` = `{ captures, swapId, swapName, profileId, from }`.
- Return a URL string, or `null` to fall back.
- Runs synchronously in a fresh JavaScriptCore context with a time limit (default 100 ms). Available: standard JavaScript, `URL`, `URLSearchParams`, `encodeURIComponent`, `decodeURIComponent`, `console.log`. Not available: network, storage, timers, DOM, modules.
- Code is capped at 64,000 characters.

## Destination rules

Every destination is checked before Safari is sent anywhere:

- It must use `app.scheme` or one of `app.extraSchemes`.
- `http`/`https` destinations are rejected. Universal Links don't fire from redirects, so they'd just reload the page.
- `javascript:`, `vbscript:`, `data:`, `file:`, `blob:`, `about:`, `filesystem:`, `view-source:`, `itms-services:` and extension schemes are always rejected.
- At most 4,096 characters, with no spaces or control characters.

## Migrations

`shared/src/schema/migrate.ts` upgrades older profiles one version at a time:

- **v1 → v2** turns `detectionRules` into `swaps` (`matchType` becomes `match.type`) and `destination.scheme` into `app.scheme`. It derives `domains` from the rule patterns and maps fallback `original`/`safari`/`none` to `stay` and `rule` to `swap`.
- Profiles from a newer LinkRouter are rejected with a message asking you to update.

To change the format: bump `CURRENT_SCHEMA_VERSION`, add a step in `migrate.ts`, and update the Swift mirror in `ios/Shared/Models/RoutingProfile.swift`.

## Bundles

Exports with several profiles use:

```json
{ "format": "linkrouter.bundle", "formatVersion": 1, "exportedAt": "…", "profiles": [ … ], "settings": { … } }
```

Import also accepts a single profile, an array, `{ "profile": … }`, `{ "profiles": [ … ] }`, and JSON wrapped in Markdown code fences.
