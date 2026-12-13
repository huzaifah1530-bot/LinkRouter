# LinkRouter

LinkRouter opens website links in the apps you choose on iPhone, including sideloaded apps. A Safari Web Extension catches links to the sites you've set up. It converts each link into the app's own URL (`https://youtu.be/abc` → `youtube://www.youtube.com/watch?v=abc`) and hands it to iOS.

Routing happens on the device. The backend is optional and only used for accounts, sync, community profiles and AI.

## Repository

| Path | What |
|---|---|
| `shared/` | Profile schema, migrations, validation, URL parser, routing engine, AI prompts, app catalogue (TypeScript). Built into JavaScriptCore bundles for iOS. |
| `extension/` | Safari extension scripts (TypeScript): content, background, popup. Built into `ios/SafariExtension/Resources`. |
| `ios/` | XcodeGen project: SwiftUI app (`LinkRouterApp/`), Safari extension native handler (`SafariExtension/`), code shared by both (`Shared/`). |
| `backend/` | REST API: Node, Express, PostgreSQL. |
| `documentation/` | [Architecture](documentation/architecture/README.md), [profile format](documentation/profile-format/README.md), [API](documentation/api/README.md). |
| `tools/` | Icon generator. |

## Building the iPhone app (no Mac needed)

`.github/workflows/ios-build.yml` builds on GitHub's macOS runners whenever `ios/`, `shared/` or `extension/` changes on `main` (or on demand from the Actions tab). It runs these steps:

1. `npm ci && npm run build:ios-resources` builds the engine, the converter sandbox, the catalogue and the extension scripts.
2. `xcodegen generate`, then an unsigned `xcodebuild`.
3. Fake-signs the app and the extension with `ldid`, so the IPA carries the App Group entitlement they share.
4. Uploads `LinkRouter-unsigned.ipa` as the `LinkRouter-unsigned-ipa` artifact.

Install the IPA with your usual sideloading tool, then:

1. Open LinkRouter once.
2. In the Settings app, go to **Apps › Safari › Extensions › LinkRouter** and turn on **Allow Extension**, then set **All Websites** to **Allow**.
3. In LinkRouter, tap **Add App**.

The workflow uses the runner label `xcode-27`, like the Vela project. To use a different runner, set the repository variable `IOS_RUNNER` (for example `macos-26`).

To build locally on a Mac:

```bash
npm ci
npm run build:ios-resources
cd ios && xcodegen generate && open LinkRouter.xcodeproj
```

## Backend

```bash
docker compose up --build            # API on http://localhost:8080/api/v1, Postgres included
```

Or run it against your own database:

```bash
cp backend/.env.example backend/.env   # set DATABASE_URL and JWT_SECRET
npm ci && npm run build
node backend/dist/server.js            # migrates and seeds the catalogue on start
```

To turn on AI generation, set `AI_PROVIDER` (`openai` for any OpenAI-compatible API, or `anthropic`), plus `AI_MODEL` and `AI_API_KEY`. Keys never leave the server. In the app, enter the server address under **Settings › Account › Server**, or set `LR_API_BASE_URL` in `ios/project.yml` to build it in.

## Development

```bash
npm ci
npm run build        # shared (validates the catalogue), extension, backend
npm run typecheck
npm run icons        # regenerate icons
```

Change the profile format in `shared/src/schema/profile.ts`, add a migration in `shared/src/schema/migrate.ts`, and mirror it in `ios/Shared/Models/RoutingProfile.swift`.

## Limits worth knowing

- iOS always asks "Open in …?" before Safari hands a link to an app.
- Only Safari is covered. Links stay in other apps' in-app browsers until those apps hand them to Safari.
- iOS only lets LinkRouter check whether the apps in its catalogue are installed. Any other app can be added by its URL scheme.
- Universal Links aren't used as destinations. iOS doesn't open them from redirects, and they don't work for re-signed apps.
