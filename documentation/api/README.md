# REST API (v1)

Base path: `/api/v1`. JSON in and out. Authenticated endpoints take `Authorization: Bearer <accessToken>`.

Errors always look like:

```json
{ "error": { "code": "invalid_profile", "message": "The profile isn't valid", "details": { "errors": [ { "path": "swaps.0.match", "message": "…" } ] } } }
```

Common codes: `validation_failed` (400), `unauthorized` (401), `forbidden` (403), `not_found` (404), `conflict` (409), `invalid_profile` (422), `rate_limited` (429), `unavailable` (503).

Rate limits:

- 300 requests a minute per IP across the API.
- 30 per 15 minutes per IP for auth endpoints.
- 6 a minute per IP for AI, plus `AI_RATE_LIMIT_PER_HOUR` and `AI_RATE_LIMIT_PER_DAY` per account.

## Authentication

Access tokens are HS256 JWTs and last 15 minutes. Refresh tokens are opaque and rotate on every use; only their SHA-256 hash is stored. Reusing a rotated refresh token revokes its whole family.

| Method | Path | Body | Notes |
|---|---|---|---|
| POST | `/auth/register` | `email`, `password` (10+), `displayName`, `deviceName?` | → session |
| POST | `/auth/login` | `email`, `password`, `deviceName?` | → session |
| POST | `/auth/refresh` | `refreshToken` | → new session |
| POST | `/auth/logout` | `refreshToken` | Revokes that device's token family |
| POST | `/auth/logout-all` | – (auth) | Revokes everything, invalidates access tokens |
| POST | `/auth/password/forgot` | `email` | Always 202 |
| POST | `/auth/password/reset` | `token`, `newPassword` | Signs out everywhere |
| POST | `/auth/password/change` | `currentPassword`, `newPassword` (auth) | Signs out everywhere |

Session: `{ accessToken, accessTokenExpiresIn, refreshToken, refreshTokenExpiresAt, user }`.

## Users

| Method | Path | Notes |
|---|---|---|
| GET | `/users/me` | |
| PATCH | `/users/me` | `displayName?`, `syncEnabled?`, `preferences?` (merged; `saveAIHistory`, `defaultVisibility`) |
| DELETE | `/users/me` | `{ password }`. Deletes the account and everything it owns |

## Profiles

| Method | Path | Notes |
|---|---|---|
| GET | `/profiles` | Your profiles (auth) |
| POST | `/profiles` | `{ profile, changelog? }` → version 1. 409 if the id exists |
| GET | `/profiles/:id` | Own, or published and not hidden |
| PATCH | `/profiles/:id` | `{ profile?, changelog?, baseVersion?, visibility?: "private" }`. A changed profile creates a new version; a stale `baseVersion` returns 409 |
| DELETE | `/profiles/:id` | Soft delete (tombstone for sync) |
| GET | `/profiles/:id/versions` | Version history (includes JSON for the owner) |
| POST | `/profiles/:id/import` | Returns a disabled copy with `metadata.upstream` and counts the download once per user. Account optional |
| GET | `/profiles/:id/export` | Latest profile JSON as a download |

Every write is validated with the shared engine. Private is the default, and PATCH can only make a profile private.

## Catalogue

| Method | Path | Notes |
|---|---|---|
| GET | `/catalogue/apps?q&category` | |
| GET | `/catalogue/apps/:id` | Includes deep links, compatibility, evidence, default profile |
| GET | `/catalogue/apps/:id/profiles` | Community profiles for this app |

## Community

| Method | Path | Notes |
|---|---|---|
| GET | `/community/popular`, `/community/recent`, `/community/search` | `q`, `category`, `verified`, `sort` (`popular`, `recent`, `downloads`, `rating`), `limit`, `offset` → `{ profiles, nextOffset }` |
| GET | `/community/categories` | |
| GET | `/community/profiles/:id` | Full details including the profile JSON, changelog, converters and author |
| POST | `/community/profiles/:id/publish` | `{ consent: true, visibility: "public" \| "unlisted" }`. Owner only |
| DELETE | `/community/profiles/:id/publish` | Unpublish |
| POST | `/community/profiles/:id/report` | `{ reason, description? }`. Enough reports from different people hide the profile until an admin reviews it |
| POST | `/community/profiles/:id/reviews` | `{ rating: 1–5, review? }`. Can't review your own |
| GET | `/community/profiles/:id/reviews` | |

## AI

| Method | Path | Notes |
|---|---|---|
| GET | `/ai/status` | `{ enabled, provider, perHour }` |
| GET | `/ai/handoff-prompt?description=` | Plain-text prompt for external assistants |
| POST | `/ai/generate-profile` | `{ description }` (auth) |
| POST | `/ai/modify-profile` | `{ profile, instruction }` (auth) |
| POST | `/ai/explain-profile` | `{ profile }` (auth) → `{ explanation, swaps, concerns }` |
| GET / DELETE | `/ai/generations` | History |

The generation response is `{ generationId, valid, profile, errors, warnings, explanation, limitations, missingInformation, evidence, tests, schemeConfirmed }`. The server makes the request as follows:

1. Find catalogue facts by name, domain or scheme.
2. Build the prompt and request a JSON object.
3. Validate the reply's envelope and the profile.
4. On problems, make one repair round with the exact errors.
5. Force `metadata.source = "ai"` and `verified = false`.
6. Run the model's own test URLs through the engine.

`schemeConfirmed` is only true when the catalogue knows the scheme.

## Sync

| Method | Path | Notes |
|---|---|---|
| GET | `/sync?cursor=N` | Changes after `N`: `{ cursor, hasMore, profiles: [{ clientId, version, deleted, profile }], settings }` |
| POST | `/sync` | `{ changes: [{ clientId, baseVersion \| null, deleted?, profile? }], settings?: { baseVersion, settings } }` → `{ applied, conflicts, rejected, settings, cursor }` |

`cursor` is a server sequence number, so device clocks don't matter. On a conflict the device keeps whichever copy was edited last (`metadata.updatedAt`). Every version stays on the server.

## Admin

Admin endpoints need `users.role = 'admin'`, which you set in the database.

`PUT/DELETE /admin/catalogue/apps/:id`, `GET /admin/reports?status`, `PATCH /admin/reports/:id`, `PATCH /admin/profiles/:id` (`verified`, `hidden`).
