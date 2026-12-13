import SwiftUI

/// Home: routing status and the apps you've set up.
struct HomeView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    @State private var path = NavigationPath()
    @State private var pendingDelete: RoutingProfile?

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section {
                    RoutingStatusCard()
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }

                if model.profiles.isEmpty {
                    Section {
                        EmptyAppsView()
                            .listRowBackground(Color.clear)
                    }
                } else {
                    Section {
                        ForEach(model.profiles) { profile in
                            NavigationLink(value: profile.id) {
                                AppRow(profile: profile)
                            }
                            .swipeActions(edge: .trailing) {
                                Button(role: .destructive) {
                                    pendingDelete = profile
                                } label: {
                                    Label("Delete", systemImage: "trash")
                                }
                                Button {
                                    duplicate(profile)
                                } label: {
                                    Label("Duplicate", systemImage: "plus.square.on.square")
                                }
                                .tint(.indigo)
                            }
                            .contextMenu {
                                Button {
                                    model.setEnabled(!profile.enabled, for: profile.id)
                                } label: {
                                    Label(profile.enabled ? "Turn Off" : "Turn On", systemImage: profile.enabled ? "pause.circle" : "play.circle")
                                }
                                Button {
                                    duplicate(profile)
                                } label: {
                                    Label("Duplicate", systemImage: "plus.square.on.square")
                                }
                                Button(role: .destructive) {
                                    pendingDelete = profile
                                } label: {
                                    Label("Delete", systemImage: "trash")
                                }
                            }
                        }
                        .onMove { source, destination in
                            model.moveProfiles(from: source, to: destination)
                        }
                    } header: {
                        Text("Your Apps")
                    } footer: {
                        if model.profiles.count > 1 {
                            Text("If two apps use the same website, the one higher in this list wins. Press and hold to reorder.")
                        }
                    }
                }

                Section {
                    Button {
                        router.showAddApp = true
                    } label: {
                        Label("Add App", systemImage: "plus.circle.fill")
                            .font(.headline)
                            .frame(maxWidth: .infinity, alignment: .center)
                            .padding(.vertical, 6)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("LinkRouter")
            .navigationDestination(for: String.self) { id in
                ProfileDetailView(profileID: id)
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    if !model.profiles.isEmpty { EditButton() }
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        router.showAddApp = true
                    } label: {
                        Image(systemName: "plus")
                    }
                    .accessibilityLabel("Add App")
                    Button {
                        router.tab = .settings
                    } label: {
                        Image(systemName: "gearshape")
                    }
                    .accessibilityLabel("Settings")
                }
            }
            .confirmationDialog(
                "Delete \(pendingDelete?.name ?? "app")?",
                isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }),
                titleVisibility: .visible
            ) {
                Button("Delete", role: .destructive) {
                    if let profile = pendingDelete { model.remove(id: profile.id) }
                    pendingDelete = nil
                }
            } message: {
                Text("Its links will open in Safari again.")
            }
            .onChange(of: router.openProfileID) { _, id in
                guard let id else { return }
                router.openProfileID = nil
                router.tab = .home
                path = NavigationPath()
                path.append(id)
            }
            .refreshable {
                model.refreshExtensionStatus()
                await SyncService.shared.sync(model: model, visible: true)
            }
        }
    }

    private func duplicate(_ profile: RoutingProfile) {
        var copy = profile
        copy.name = "\(profile.name) Copy"
        copy.enabled = false
        copy.metadata.upstream = nil
        model.add(copy)
    }
}

/// One configured app.
private struct AppRow: View {
    @Environment(AppModel.self) private var model
    let profile: RoutingProfile

    var body: some View {
        HStack(spacing: 14) {
            AppIconView(profile: profile, size: 46)
                .opacity(profile.enabled ? 1 : 0.45)
            VStack(alignment: .leading, spacing: 3) {
                Text(profile.name)
                    .font(.headline)
                    .foregroundStyle(profile.enabled ? .primary : .secondary)
                Text(subtitle)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            Spacer(minLength: 8)
            Toggle("", isOn: Binding(
                get: { profile.enabled },
                set: { model.setEnabled($0, for: profile.id) }
            ))
            .labelsHidden()
            .accessibilityLabel("\(profile.name) enabled")
        }
        .padding(.vertical, 4)
    }

    private var subtitle: String {
        let swaps = profile.enabledSwapCount
        let converters = profile.enabledConverterCount
        var parts = ["\(swaps) \(swaps == 1 ? "URL rule" : "URL rules")"]
        if converters > 0 { parts.append("\(converters) \(converters == 1 ? "converter" : "converters")") }
        if !profile.enabled { parts.insert("Off", at: 0) }
        return parts.joined(separator: " · ")
    }
}

/// Global switch, extension status and counts.
struct RoutingStatusCard: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(alignment: .center, spacing: 14) {
                ZStack {
                    Circle()
                        .fill((model.isEnabled ? LRTheme.success : Color.gray).gradient)
                        .frame(width: 44, height: 44)
                    Image(systemName: model.isEnabled ? "arrow.triangle.branch" : "pause.fill")
                        .font(.system(size: 19, weight: .bold))
                        .foregroundStyle(.white)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text(model.isEnabled ? "Routing On" : "Routing Off")
                        .font(.title3.weight(.bold))
                    Text(model.isEnabled ? "Links open in your apps" : "All links stay in Safari")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Toggle("Routing", isOn: Binding(get: { model.isEnabled }, set: { model.isEnabled = $0 }))
                    .labelsHidden()
            }

            Divider()

            HStack(spacing: 0) {
                stat(value: "\(model.activeProfileCount)", label: "Active")
                stat(value: "\(model.profiles.count)", label: "Apps")
                Button {
                    router.tab = .settings
                } label: {
                    VStack(spacing: 2) {
                        Image(systemName: model.extensionSeenRecently ? "checkmark.seal.fill" : "puzzlepiece.extension")
                            .font(.title3)
                            .foregroundStyle(model.extensionSeenRecently ? LRTheme.success : LRTheme.warning)
                        Text(model.extensionSeenRecently ? "Extension On" : "Set Up Safari")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.plain)
            }

            if !AppGroup.isAvailable {
                Label("The Safari extension can't read your settings: this install has no App Group. See Settings › Safari Extension.", systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote)
                    .foregroundStyle(LRTheme.warning)
            }
            if let error = model.lastSaveError {
                Label("Couldn't save: \(error)", systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote)
                    .foregroundStyle(.red)
            }
        }
        .padding(18)
        .lrGlass(cornerRadius: 24)
        .padding(.vertical, 4)
    }

    private func stat(value: String, label: String) -> some View {
        VStack(spacing: 2) {
            Text(value).font(.title3.weight(.bold)).monospacedDigit()
            Text(label).font(.caption).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity)
    }
}

private struct EmptyAppsView: View {
    @Environment(AppRouter.self) private var router

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "arrow.triangle.branch")
                .font(.system(size: 40, weight: .semibold))
                .foregroundStyle(LRTheme.accent)
            Text("No Apps Yet")
                .font(.title3.weight(.semibold))
            Text("Add an app, and links to its website will open in the app instead of Safari.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            Button("Add Your First App") { router.showAddApp = true }
                .buttonStyle(.borderedProminent)
                .padding(.top, 4)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
    }
}
