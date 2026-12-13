import SwiftUI

/// Add an app: from what's installed, from the catalogue, or by hand.
struct AddAppView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @State private var mode: Mode = .catalogue
    @State private var search = ""
    private let catalogue = CatalogueStore.shared

    enum Mode: String, CaseIterable, Identifiable {
        case installed = "Installed", catalogue = "Catalogue", custom = "Custom"
        var id: String { rawValue }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Picker("Source", selection: $mode) {
                        ForEach(Mode.allCases) { Text($0.rawValue).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                }

                switch mode {
                case .installed: installedSection
                case .catalogue: catalogueSections
                case .custom: customSection
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Add App")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text: $search, prompt: "Search apps or websites")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
            .navigationDestination(for: CatalogueApp.self) { app in
                CatalogueAppDetailView(app: app) { added in
                    dismiss()
                    router.openProfileID = added.id
                }
            }
            .onAppear { catalogue.detectInstalledApps() }
        }
    }

    private func matches(_ app: CatalogueApp) -> Bool {
        let q = search.trimmingCharacters(in: .whitespaces).lowercased()
        guard !q.isEmpty else { return true }
        return app.name.lowercased().contains(q) || app.domains.contains { $0.contains(q) } || app.scheme.contains(q)
    }

    private func isAdded(_ app: CatalogueApp) -> Bool {
        model.profiles.contains { $0.metadata.catalogueId == app.id || $0.app.scheme == app.scheme }
    }

    @ViewBuilder
    private var installedSection: some View {
        let apps = catalogue.installedApps.filter(matches)
        Section {
            if apps.isEmpty {
                Text("No catalogue apps were found on this iPhone. iOS only lets LinkRouter check for apps in its catalogue. You can still add any app under Custom.")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            ForEach(apps) { app in
                NavigationLink(value: app) { CatalogueRow(app: app, added: isAdded(app), installed: true) }
            }
        } footer: {
            Text("iOS doesn't let apps see everything you have installed. LinkRouter can only check for the apps it knows about.")
        }
    }

    @ViewBuilder
    private var catalogueSections: some View {
        ForEach(catalogue.categories, id: \.self) { category in
            let apps = catalogue.apps.filter { $0.category == category && matches($0) }
            if !apps.isEmpty {
                Section(category) {
                    ForEach(apps) { app in
                        NavigationLink(value: app) {
                            CatalogueRow(app: app, added: isAdded(app), installed: catalogue.isInstalled(scheme: app.scheme) == true)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var customSection: some View {
        Section {
            NavigationLink {
                CustomAppForm { profile in
                    let added = model.add(profile)
                    dismiss()
                    router.openProfileID = added.id
                }
            } label: {
                SettingsRow(title: "Set Up Manually", symbol: "hammer.fill", color: .gray)
            }
            NavigationLink {
                AIGeneratorView { added in
                    dismiss()
                    router.openProfileID = added.id
                }
            } label: {
                SettingsRow(title: "Create with AI", symbol: "sparkles", color: .purple)
            }
            Button {
                dismiss()
                router.importText = ""
                router.showImport = true
            } label: {
                SettingsRow(title: "Import JSON", symbol: "square.and.arrow.down.fill", color: .blue)
            }
            .foregroundStyle(.primary)
        } footer: {
            Text("Any app with a URL scheme works, including sideloaded apps. You only need its scheme (like myapp://) and the websites whose links it should open.")
        }
    }
}

private struct CatalogueRow: View {
    let app: CatalogueApp
    let added: Bool
    let installed: Bool

    var body: some View {
        HStack(spacing: 12) {
            AppIconView(symbol: app.symbol, color: app.color, name: app.name, size: 40)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 6) {
                    Text(app.name).font(.body.weight(.semibold))
                    if added { Badge(text: "Added", color: .secondary) }
                    if installed { Badge(text: "Installed", color: LRTheme.success) }
                }
                Text(app.domains.joined(separator: ", "))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .padding(.vertical, 2)
    }
}

/// What a catalogue app does before you add it.
struct CatalogueAppDetailView: View {
    @Environment(AppModel.self) private var model
    let app: CatalogueApp
    let onAdded: (RoutingProfile) -> Void
    @State private var schemeResult: Bool?

    var body: some View {
        List {
            Section {
                HStack(spacing: 14) {
                    AppIconView(symbol: app.symbol, color: app.color, name: app.name, size: 60)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(app.name).font(.title2.weight(.bold))
                        Text("\(app.scheme)://").font(.subheadline.monospaced()).foregroundStyle(.secondary)
                    }
                }
                .padding(.vertical, 4)
                Text(app.description)
            }

            Section("Websites") {
                ForEach(app.domains, id: \.self) { Text($0).font(.body.monospaced()) }
            }

            Section("Links It Opens") {
                ForEach(app.defaultProfile.swaps) { swap in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(swap.name)
                        Text(swap.match.summary).font(.footnote.monospaced()).foregroundStyle(.secondary)
                    }
                }
            }

            if !app.compatibility.isEmpty {
                Section("Good to Know") {
                    ForEach(app.compatibility, id: \.self) { Label($0, systemImage: "info.circle").font(.subheadline) }
                }
            }

            Section {
                ForEach(app.evidence, id: \.self) { item in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.claim).font(.subheadline)
                        Text(item.source == "documentation" ? "From the app's documentation" : "From community knowledge")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
                Button {
                    SchemeTester.test(scheme: app.scheme) { schemeResult = $0 }
                } label: {
                    Label("Test \(app.scheme)://", systemImage: "play.circle")
                }
                if let schemeResult {
                    Label(schemeResult ? "The app opened" : "No app answered \(app.scheme)://", systemImage: schemeResult ? "checkmark.circle.fill" : "xmark.circle.fill")
                        .foregroundStyle(schemeResult ? LRTheme.success : .red)
                }
            } header: {
                Text("Where This Comes From")
            } footer: {
                Text("Catalogue profiles haven't been tested on every device. Testing opens the app if it's installed.")
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle(app.name)
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) {
            Button {
                let added = model.addFromCatalogue(app)
                StatusPillCenter.shared.flash("Added \(app.name)")
                onAdded(added)
            } label: {
                Text("Add \(app.name)")
                    .font(.headline)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .padding()
            .background(.bar)
        }
    }
}
