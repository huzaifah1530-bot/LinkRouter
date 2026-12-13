import SwiftUI
import UIKit

/// Settings: a short list of categories, like the Settings app.
struct SettingsView: View {
    @Environment(AppModel.self) private var model
    private var account: AccountStore { .shared }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    NavigationLink { AccountView() } label: { accountRow }
                }

                Section {
                    NavigationLink { GeneralSettingsView() } label: {
                        SettingsRow(title: "General", symbol: "gearshape.fill", color: .gray, value: model.isEnabled ? "On" : "Off")
                    }
                    NavigationLink { ExtensionGuideView() } label: {
                        SettingsRow(title: "Safari Extension", symbol: "safari.fill", color: .blue, value: model.extensionSeenRecently ? "Active" : "Set Up")
                    }
                }

                Section {
                    NavigationLink { ProfilesSettingsView() } label: {
                        SettingsRow(title: "Profiles & Sync", symbol: "arrow.triangle.2.circlepath", color: .green, value: "\(model.profiles.count)")
                    }
                    NavigationLink { AISettingsView() } label: {
                        SettingsRow(title: "AI", symbol: "sparkles", color: .purple)
                    }
                    NavigationLink { URLTesterView(profile: nil) } label: {
                        SettingsRow(title: "Try a Link", symbol: "testtube.2", color: .orange)
                    }
                }

                Section {
                    NavigationLink { AboutView() } label: {
                        SettingsRow(title: "About", symbol: "info.circle.fill", color: .indigo, value: AppPreferences.appVersion)
                    }
                }
            }
            .navigationTitle("Settings")
        }
    }

    private var accountRow: some View {
        HStack(spacing: 12) {
            if let user = account.user {
                Text(String(user.displayName.prefix(1)).uppercased())
                    .font(.title3.weight(.bold))
                    .foregroundStyle(.white)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(LRTheme.accent.gradient))
            } else {
                Image(systemName: "person.crop.circle.fill")
                    .font(.system(size: 44))
                    .foregroundStyle(LRTheme.accent)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(account.user?.displayName ?? "Sign In").font(.headline)
                Text(account.isSignedIn ? "Sync, community and AI" : "Optional. Routing works without an account")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
    }
}

// MARK: - General

struct GeneralSettingsView: View {
    @Environment(AppModel.self) private var model
    @AppStorage(AppPreferences.appearanceKey) private var appearance = AppPreferences.Appearance.dark.rawValue

    var body: some View {
        Form {
            Section {
                Toggle("Open Links in Apps", isOn: Binding(get: { model.isEnabled }, set: { model.isEnabled = $0 }))
            } footer: {
                Text("Turn off to keep every link in Safari without changing your apps.")
            }

            Section {
                Picker("After the App Opens", selection: Binding(
                    get: { model.settings.afterSwap },
                    set: { value in model.updateSettings { $0.afterSwap = value } }
                )) {
                    ForEach(AfterSwap.allCases, id: \.self) { Text($0.label).tag($0) }
                }
                Picker("Open the App", selection: Binding(
                    get: { model.settings.defaultTrigger },
                    set: { value in model.updateSettings { $0.defaultTrigger = value } }
                )) {
                    Text("When I Arrive at a Rule").tag(SwapTrigger.standard)
                    Text("Every Time the Page Changes").tag(SwapTrigger.everyChange)
                }
                Toggle("Respect “Cancel”", isOn: Binding(
                    get: { model.settings.respectDecline },
                    set: { value in model.updateSettings { $0.respectDecline = value } }
                ))
            } header: {
                Text("Routing")
            } footer: {
                Text("With Respect “Cancel” on, tapping Cancel on “Open in app?” keeps that tab in Safari until you leave the site.")
            }

            Section {
                FallbackPicker(
                    title: "If a Link Can't Be Converted",
                    fallback: Binding(
                        get: { Optional(model.settings.defaultFallback) },
                        set: { value in model.updateSettings { $0.defaultFallback = value ?? .next } }
                    ),
                    swaps: [],
                    allowInherit: false
                )
                Picker("Converter Time Limit", selection: Binding(
                    get: { model.settings.converterTimeoutMs },
                    set: { value in model.updateSettings { $0.converterTimeoutMs = value } }
                )) {
                    Text("50 ms").tag(50)
                    Text("100 ms").tag(100)
                    Text("250 ms").tag(250)
                    Text("500 ms").tag(500)
                }
            } header: {
                Text("Defaults")
            } footer: {
                Text("Apps and rules can override the fallback.")
            }

            Section("Appearance") {
                Picker("Theme", selection: $appearance) {
                    ForEach(AppPreferences.Appearance.allCases) { Text($0.label).tag($0.rawValue) }
                }
                .pickerStyle(.segmented)
            }
        }
        .navigationTitle("General")
        .navigationBarTitleDisplayMode(.inline)
    }
}

// MARK: - Safari extension

struct ExtensionGuideView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Form {
            Section {
                if let heartbeat = model.heartbeat, let date = heartbeat.lastSeenDate {
                    Label("Last active \(date.formatted(.relative(presentation: .named)))", systemImage: model.extensionSeenRecently ? "checkmark.seal.fill" : "clock")
                        .foregroundStyle(model.extensionSeenRecently ? LRTheme.success : .secondary)
                    LabeledContent("Settings It Has", value: "Version \(heartbeat.configVersion)")
                } else {
                    Label("Not seen yet. Finish the steps below, then open any web page in Safari.", systemImage: "puzzlepiece.extension")
                }
                LabeledContent("Current Settings", value: "Version \(model.configuration.version)")
            } header: {
                Text("Status")
            } footer: {
                Text("The extension picks up changes the next time Safari loads a page. You don't need to reopen LinkRouter.")
            }

            Section("Turn It On") {
                step(1, "Open the Settings app and go to Apps › Safari › Extensions.")
                step(2, "Tap LinkRouter and turn on Allow Extension.")
                step(3, "Under Permissions, set All Websites to Allow. LinkRouter needs this to see which links you open.")
                step(4, "Optional: turn on Allow in Private Browsing.")
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                }
            }

            Section {
                Label("Links are checked on this iPhone. They're never sent to LinkRouter's servers.", systemImage: "lock.shield")
                Label("The extension only acts on websites you've added to an app. Everywhere else it does nothing.", systemImage: "eye.slash")
                Label("iOS asks “Open in …?” before every handoff. Apps can't skip that.", systemImage: "hand.raised")
            } header: {
                Text("Permissions and Privacy")
            }

            Section {
                Label("Use Safari's extension menu (the puzzle piece in the address bar) for “Open in …” and “Pause on this site”.", systemImage: "puzzlepiece")
                Label("Links stay in apps' own in-app browsers until they hand them to Safari.", systemImage: "rectangle.on.rectangle")
            } header: {
                Text("Tips")
            }

            Section {
                LabeledContent("Sharing With Extension", value: SharedStorage.channel.label)
                    .foregroundStyle(SharedStorage.isConnected ? Color.primary : LRTheme.warning)
                LabeledContent("Using", value: SharedStorage.detail)
                LabeledContent("Groups in Signature", value: AppGroup.provisioned.isEmpty ? "None" : AppGroup.provisioned.joined(separator: ", "))
                LabeledContent("Groups Tried", value: AppGroup.candidates.joined(separator: ", "))
                LabeledContent("Bundle ID", value: Bundle.main.bundleIdentifier ?? "?")
                if let heartbeat = model.heartbeat {
                    LabeledContent("Extension Uses", value: heartbeat.appGroup)
                }
                if !SharedStorage.isConnected {
                    Label("Neither an App Group nor the shared keychain works on this install, so the extension can't read your settings. Re-sign with a profile that includes an App Group.", systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(LRTheme.warning)
                } else if SharedStorage.channel == .keychain {
                    Label("No App Group in this signature, so settings are shared through the keychain instead. That works the same.", systemImage: "info.circle")
                        .font(.footnote)
                }
                Button("Copy Diagnostics") {
                    UIPasteboard.general.string = diagnostics
                    StatusPillCenter.shared.flash("Copied")
                }
            } header: {
                Text("Diagnostics")
            }
        }
        .navigationTitle("Safari Extension")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { model.refreshExtensionStatus() }
    }

    private var diagnostics: String {
        [
            "LinkRouter \(AppPreferences.appVersion)",
            "Bundle ID: \(Bundle.main.bundleIdentifier ?? "?")",
            "Channel: \(SharedStorage.channel.label) (\(SharedStorage.detail))",
            "Groups in signature: \(AppGroup.provisioned.joined(separator: ", "))",
            "Groups tried: \(AppGroup.candidates.joined(separator: ", "))",
            "Keychain groups: \(SharedKeychain.groups.map { $0 ?? "default" }.joined(separator: ", "))",
            "Extension: \(model.heartbeat.map { "\($0.appGroup), last seen \($0.lastSeen), config v\($0.configVersion)" } ?? "not seen")",
            "Config version: \(model.configuration.version)",
        ].joined(separator: "\n")
    }

    private func step(_ number: Int, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text("\(number)")
                .font(.footnote.weight(.bold))
                .foregroundStyle(.white)
                .frame(width: 22, height: 22)
                .background(Circle().fill(LRTheme.accent))
            Text(text)
        }
    }
}

// MARK: - Profiles and sync

struct ProfilesSettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @AppStorage(AppPreferences.defaultVisibilityKey) private var defaultVisibility = "public"
    @State private var autoSync = true
    private var sync: SyncService { .shared }
    private var account: AccountStore { .shared }

    var body: some View {
        Form {
            Section {
                Toggle("Sync Automatically", isOn: $autoSync)
                    .onChange(of: autoSync) { _, value in sync.autoSync = value }
                    .disabled(!account.isSignedIn)
                Button {
                    Task { await sync.sync(model: model, visible: true) }
                } label: {
                    HStack {
                        Text("Sync Now")
                        if sync.isSyncing { Spacer(); ProgressView() }
                    }
                }
                .disabled(!account.isSignedIn || sync.isSyncing)
                if let last = model.ledger.lastSync {
                    LabeledContent("Last Synced", value: last.formatted(.relative(presentation: .named)))
                }
                if let error = sync.lastError {
                    Text(error).font(.footnote).foregroundStyle(.red)
                }
            } header: {
                Text("Cloud Sync")
            } footer: {
                Text(account.isSignedIn
                     ? "Your apps and settings sync between your devices. Routing never waits for the network."
                     : "Sign in to sync your apps between devices.")
            }

            Section {
                Button {
                    router.importText = ""
                    router.showImport = true
                } label: {
                    Label("Import Profiles", systemImage: "square.and.arrow.down")
                }
                ShareLink(item: model.exportAll(), preview: SharePreview("LinkRouter Profiles.json")) {
                    Label("Export All Profiles", systemImage: "square.and.arrow.up")
                }
                .disabled(model.profiles.isEmpty)
            } header: {
                Text("Import and Export")
            } footer: {
                Text("Exports are JSON files you can keep as a backup or share. Imported apps start turned off.")
            }

            Section {
                Picker("When Publishing", selection: $defaultVisibility) {
                    Text("Public").tag("public")
                    Text("Unlisted").tag("unlisted")
                }
            } header: {
                Text("Sharing")
            } footer: {
                Text("Profiles stay private unless you publish them. Publishing always asks first.")
            }
        }
        .navigationTitle("Profiles & Sync")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { autoSync = sync.autoSync }
    }
}

// MARK: - AI

struct AISettingsView: View {
    @Environment(AppModel.self) private var model
    @State private var status: AIStatus?
    @State private var history: [AIHistoryItem] = []
    @State private var saveHistory = true
    @State private var error: String?
    private var account: AccountStore { .shared }

    var body: some View {
        Form {
            Section {
                LabeledContent("Server AI", value: status == nil ? "Not connected" : (status?.enabled == true ? "Available" : "Off"))
                NavigationLink {
                    AIGeneratorView { _ in }
                } label: {
                    Text("Create a Profile with AI")
                }
                Button {
                    UIPasteboard.general.string = model.engine.externalPrompt(description: "")
                    StatusPillCenter.shared.flash("Prompt copied")
                } label: {
                    Label("Copy Prompt for Another AI", systemImage: "doc.on.doc")
                }
            } footer: {
                Text("Built-in AI runs on your LinkRouter server; the app never holds an AI key. The copied prompt works with any assistant.")
            }

            if account.isSignedIn {
                Section {
                    Toggle("Keep Generation History", isOn: $saveHistory)
                        .onChange(of: saveHistory) { _, value in
                            Task { try? await account.update(preferences: ["saveAIHistory": value]) }
                        }
                    ForEach(history) { item in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(item.description ?? "").lineLimit(2)
                            Text(item.kind.capitalized + " · " + item.status + " · " + String(item.createdAt.prefix(10)))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    if !history.isEmpty {
                        Button("Clear History", role: .destructive) {
                            Task {
                                try? await AIService.clearHistory()
                                history = []
                            }
                        }
                    }
                } header: {
                    Text("History")
                } footer: {
                    Text("When history is off, the server only counts requests for rate limits.")
                }
            }
            if let error { Section { Text(error).foregroundStyle(.red) } }
        }
        .navigationTitle("AI")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            status = await AIService.status()
            if account.isSignedIn {
                if case .bool(let value)? = account.user?.preferences?["saveAIHistory"] { saveHistory = value }
                do { history = try await AIService.history() } catch { self.error = error.localizedDescription }
            }
        }
    }
}
