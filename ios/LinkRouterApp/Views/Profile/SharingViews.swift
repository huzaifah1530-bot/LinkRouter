import SwiftUI

/// Publishing needs explicit consent: this screen shows exactly what will be shared first.
struct PublishView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var model
    let profile: RoutingProfile

    @State private var visibility = UserDefaults.standard.string(forKey: AppPreferences.defaultVisibilityKey) ?? "public"
    @State private var changelog = ""
    @State private var consent = false
    @State private var working = false
    @State private var error: String?

    private var account: AccountStore { .shared }

    var body: some View {
        Form {
            if !account.isSignedIn {
                Section {
                    Label("Sign in under Settings › Account to share profiles.", systemImage: "person.crop.circle.badge.exclamationmark")
                }
            } else {
                Section {
                    LabeledContent("App", value: profile.name)
                    LabeledContent("Websites", value: profile.domains.joined(separator: ", "))
                    LabeledContent("URL Rules", value: "\(profile.swaps.count)")
                    LabeledContent("JavaScript Converters", value: "\(profile.converters.count)")
                    LabeledContent("Shown As", value: account.user?.displayName ?? "")
                } header: {
                    Text("What Gets Shared")
                } footer: {
                    Text("The whole profile, including converter code, becomes readable by anyone. Your other apps, your settings and your browsing are never shared.")
                }

                Section {
                    Picker("Visibility", selection: $visibility) {
                        Text("Public (listed in Discover)").tag("public")
                        Text("Unlisted (link only)").tag("unlisted")
                    }
                    TextField("What changed (optional)", text: $changelog, axis: .vertical)
                }

                Section {
                    Toggle("I want to share this profile publicly", isOn: $consent)
                }

                if let error {
                    Section { Label(error, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red) }
                }
            }
        }
        .navigationTitle("Publish")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                if working { ProgressView() } else {
                    Button("Publish") { Task { await publish() } }
                        .disabled(!consent || !account.isSignedIn)
                }
            }
        }
    }

    private func publish() async {
        let report = model.validate(profile)
        guard report.ok else {
            error = report.errors.first?.message ?? "Fix this profile's problems first."
            return
        }
        working = true
        defer { working = false }
        var shared = profile
        shared.metadata.author = account.user?.displayName
        do {
            _ = try await CommunityService.publish(shared, visibility: visibility, changelog: changelog)
            StatusPillCenter.shared.flash("Published \(profile.name)")
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// Plain-language explanation of a profile from the AI service.
struct ExplainView: View {
    @Environment(\.dismiss) private var dismiss
    let profile: RoutingProfile

    @State private var result: AIExplanation?
    @State private var error: String?
    @State private var loading = false

    var body: some View {
        List {
            if loading {
                HStack { ProgressView(); Text("Asking the AI…").foregroundStyle(.secondary) }
            }
            if let error {
                Label(error, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red)
            }
            if let result {
                Section { Text(result.explanation) }
                if !result.swaps.isEmpty {
                    Section("Rules") {
                        ForEach(Array(result.swaps.enumerated()), id: \.offset) { item in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(item.element.summary ?? "")
                                if let input = item.element.example?.input {
                                    Text(input).font(.caption.monospaced()).foregroundStyle(.secondary)
                                }
                                if let output = item.element.example?.output {
                                    Text("→ \(output)").font(.caption.monospaced()).foregroundStyle(.secondary)
                                }
                            }
                        }
                    }
                }
                if !result.concerns.isEmpty {
                    Section("Things to Check") {
                        ForEach(result.concerns, id: \.self) { Label($0, systemImage: "exclamationmark.circle") }
                    }
                }
            }
        }
        .navigationTitle("Explain \(profile.name)")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        .task {
            guard result == nil else { return }
            guard AccountStore.shared.isSignedIn else {
                error = "Sign in under Settings › Account to use AI features."
                return
            }
            loading = true
            defer { loading = false }
            do { result = try await AIService.explain(profile: profile) } catch { self.error = error.localizedDescription }
        }
    }
}
