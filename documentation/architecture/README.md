# Architecture

```
┌──────────────── iPhone ──────────────────────────────────────────────┐
│                                                                      │
│  Safari                                                              │
│   ├─ content.js  (every page, exits unless the site is configured)   │
│   ├─ background.js (tab state, declines, loop guard)                 │
│   └─ popup (Open in …, Pause on this site)                           │
│            │ browser.runtime.sendNativeMessage                       │
│            ▼                                                         │
│  SafariWebExtensionHandler (native, Swift)                           │
│   ├─ reads App Group configuration.json                              │
│   ├─ CoreEngine → linkrouter-core.js in JavaScriptCore               │
│   └─ ConverterSandbox → fresh time-limited JSContext per converter   │
│            ▲                                                         │
│            │ App Group (atomic file + version)                       │
│  LinkRouter app (SwiftUI)                                            │
│   ├─ AppModel → ConfigurationStore                                   │
│   ├─ CoreEngine (same JS engine: validation, previews, tester)       │
│   └─ APIClient → backend (optional)                                  │
└──────────────────────────────────────────────────────────────────────┘
                     │ HTTPS (account, sync, community, AI only)
                     ▼
            Backend (Node + Express + PostgreSQL)
            auth · users · profiles · catalogue · community · ai · sync
```

## One engine everywhere

`shared/` is TypeScript with a single dependency (zod). It contains the profile schema, migrations, validation, URL parsing, matching, templates, destination checks, the router and the AI prompts. It's used in three ways:

- **Node (backend):** imported directly for validation, catalogue seeding and checking AI output.
- **JavaScriptCore (iOS app and the extension's native handler):** bundled into `ios/Shared/Resources/linkrouter-core.js`. JavaScriptCore has no `URL` class, so the engine uses its own parser (`shared/src/url/parse.ts`) on every platform. This gives the same result everywhere.
- **Safari (content and background scripts):** only the tiny domain matcher is bundled, so pages that LinkRouter doesn't handle cost almost nothing.

Adding an app or swap is a data change. Nothing in the engine is app-specific.

## Routing flow

1. **Page load (`content.js`).** It runs at `document_start` in the top frame. It reads the cached domain list from `storage.local` and exits unless the host belongs to a configured app.
2. **Route request.** The content script sends `{url, fromUrl, navigationType}` to the background. `fromUrl` is `document.referrer` on page loads and the previous URL for in-page changes. Single-page sites are watched by polling `location.href`. `popstate` (back/forward) is ignored.
3. **Background checks.** The background checks, in order: pause list, fallback bypass, declined prompt. It then calls the native handler with `type: "route"`.
4. **Native handler.** It reads `configuration.json` from the App Group. It loads the file into the engine only when `version` changed, and returns the engine's decision.
5. **Engine.** The engine normalises the URL, finds profiles by domain, collects matching swaps and sorts them deterministically. It evaluates the trigger (or `shouldSwap`), converts with a template or a sandboxed converter, validates the destination and applies fallbacks.
6. **Handoff.** On `swap`, the content script sets `location.href` to the app URL and iOS shows "Open in …?". If the page becomes hidden within 10 seconds, the app opened. The tab then goes back, or closes if there's no history (setting: *After the App Opens*). Otherwise the prompt was cancelled, and the tab is left alone until you leave that app's site.
7. **Fallback navigation.** On `navigate` (fallback URL), the background lets that one URL through once.

The URL conversion (engine) is separate from the handoff (extension scripts). If the iOS handoff mechanism changes, only `content.js` changes.

## Configuration sharing and updates

- The app writes `configuration.json` in the App Group with `NSFileCoordinator`. The write is atomic: a temporary file is renamed into place. The previous good file is kept as `configuration.previous.json`.
- Every save increases `version`. The extension doesn't rely on being woken up. The background asks the native side for `state` at most every 30 seconds, and every `route` reply carries the current version. A newly added domain is picked up within 30 seconds of browsing; edits to existing apps apply on the next request.
- Invalid profiles are skipped individually, so one broken profile can't disable routing for the others.
- The extension writes `extension-status.json` (heartbeat) so the app can show whether it's active.

## App Group on sideloaded installs

The App Group id is read at runtime (`ios/Shared/Storage/AppGroup.swift`), in this order:

1. `ALTAppGroups` in Info.plist, written by AltStore/SideStore when they rename groups. The extension also checks its containing app.
2. `LRAppGroupIdentifier` (build setting `LR_APP_GROUP`).
3. `group.com.linkrouter.app`.

CI fake-signs both binaries with `ldid` so the unsigned IPA carries the App Group entitlement for the re-signing tool. If an install ends up without the group, the app and the extension's popup both say so.

## Converter sandbox

`ConverterSandbox.run` creates a new `JSContextGroup` and context for every call. A bare JavaScriptCore context has no network, file, timer, storage or DOM APIs. The only additions are `linkrouter-sandbox.js` (`URL`, `URLSearchParams`, a recording `console`) and the call harness.

Runaway code is stopped with `JSContextGroupSetExecutionTimeLimit`. JavaScriptCore exports this function but doesn't declare it publicly, so it's resolved with `dlsym`; the About screen shows whether the watchdog is active. JavaScriptCore has no memory cap. A converter that allocates huge amounts of memory can crash the extension process. That fails safe: the link simply stays in Safari.

The engine itself runs in a separate trusted context. Profile code never runs there, and every returned destination is validated.

## Privacy

- URLs are matched on the device. The backend never receives navigation URLs.
- The backend only gets what a cloud feature needs: account details, synced profiles and settings, published profiles, reviews and reports, and AI requests (history can be turned off).
- Tokens are kept in the Keychain (`AfterFirstUnlockThisDeviceOnly`). The API client uses an ephemeral session with no cookies or cache.
