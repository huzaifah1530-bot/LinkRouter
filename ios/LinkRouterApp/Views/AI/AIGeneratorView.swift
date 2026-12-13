import SwiftUI
import UIKit

/// Describe an app in plain words and get a routing profile. Works two ways:
///   - with your LinkRouter server's AI (needs an account)
///   - by copying a complete prompt into any other assistant and pasting its JSON back
struct AIGeneratorView: View {
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router
    let onAdded: (RoutingProfile) -> Void

    @State private var description = ""
    @State private var generating = false
    @State private var generation: AIGeneration?
    @State private var generated: ValidationReport?
    @State private var error: String?
    @State private var aiStatus: AIStatus?
    @State private var showPaste = false
    @State private var schemeTest: Bool?

    private var account: AccountStore { .shared }

    var body: some View {
        Form {
            Section {
                TextField("I want links from soundcloud.com to open in the SoundCloud app", text: $description, axis: .vertical)
                    .lineLimit(3...8)
            } header: {
                Text("Describe the App")
            } footer: {
                Text("Mention the website and the app. Sideloaded apps work too; include the app's URL scheme if you know it.")
            }

            Section {
                Button {
                    Task { await generate() }
                } label: {
                    HStack {
                        Label("Generate", systemImage: "sparkles")
                        if generating {
                            Spacer()
                            ProgressView()
                        }
                    }
                }
                .disabled(!canGenerate)
                if let message = serverAIMessage {
                    Text(message).font(.footnote).foregroundStyle(.secondary)
                }
            } header: {
                Text("LinkRouter AI")
            }

            Section {
                Button {
                    UIPasteboard.general.string = model.engine.externalPrompt(description: description)
                    StatusPillCenter.shared.flash("Prompt copied")
                } label: {
                    Label("Copy Prompt for Another AI", systemImage: "doc.on.doc")
                }
                Button {
                    showPaste = true
                } label: {
                    Label("Paste the AI's Answer", systemImage: "doc.on.clipboard")
                }
            } header: {
                Text("Use Any AI Assistant")
            } footer: {
                Text("The copied prompt explains LinkRouter's format and rules. Paste it into ChatGPT, Claude or another assistant, then paste its JSON back here.")
            }

            if let error {
                Section { Label(error, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red) }
            }

            if let generation {
                resultSections(generation)
            }
        }
        .navigationTitle("Create with AI")
        .navigationBarTitleDisplayMode(.inline)
        .task { aiStatus = await AIService.status() }
        .sheet(isPresented: $showPaste) {
            NavigationStack { ImportView(initialText: UIPasteboard.general.string ?? "") }
        }
    }

    private var canGenerate: Bool {
        !generating && description.trimmingCharacters(in: .whitespacesAndNewlines).count >= 5 && account.isSignedIn && aiStatus?.enabled == true
    }

    private var serverAIMessage: String? {
        if !APIClient.shared.isConfigured { return "Add a LinkRouter server in Settings › Account to use built-in AI, or use another assistant below." }
        if !account.isSignedIn { return "Sign in under Settings › Account to use built-in AI." }
        if aiStatus == nil { return nil }
        if aiStatus?.enabled == false { return "AI generation isn't turned on for this server. Use another assistant below." }
        return nil
    }

    @ViewBuilder
    private func resultSections(_ generation: AIGeneration) -> some View {
        if let profile = generated?.profile {
            Section {
                HStack(spacing: 12) {
                    AppIconView(profile: profile, size: 44)
                    VStack(alignment: .leading) {
                        Text(profile.name).font(.headline)
                        Text("\(profile.app.scheme)://").font(.footnote.monospaced()).foregroundStyle(.secondary)
                    }
                }
                Text(generation.explanation).font(.subheadline)
                ForEach(profile.swaps) { swap in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(swap.name)
                        Text("\(swap.match.summary) → \(swap.output.summary)").font(.caption.monospaced()).foregroundStyle(.secondary)
                    }
                }
            } header: {
                Text("Suggested Profile")
            }

            if !generation.schemeConfirmed {
                Section {
                    Label("LinkRouter couldn't confirm that \(profile.app.scheme):// exists. Test it before relying on this profile.", systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(LRTheme.warning)
                    Button {
                        SchemeTester.test(scheme: profile.app.scheme) { schemeTest = $0 }
                    } label: {
                        Label("Test \(profile.app.scheme)://", systemImage: "play.circle")
                    }
                    if let schemeTest {
                        Label(schemeTest ? "An app opened" : "No installed app answered", systemImage: schemeTest ? "checkmark.circle.fill" : "xmark.circle.fill")
                            .foregroundStyle(schemeTest ? LRTheme.success : .red)
                    }
                }
            }

            if !generation.tests.isEmpty {
                Section("Example Links") {
                    ForEach(generation.tests, id: \.self) { test in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(test.input).font(.caption.monospaced())
                            Text("→ \(test.actual ?? test.note ?? "stays in Safari")").font(.caption.monospaced())
                                .foregroundStyle(test.matches ? LRTheme.success : .secondary)
                        }
                    }
                }
            }

            let notes = generation.limitations + generation.missingInformation + generation.warnings
            if !notes.isEmpty {
                Section("Limitations") {
                    ForEach(notes, id: \.self) { Label($0, systemImage: "info.circle").font(.footnote) }
                }
            }

            Section {
                Button {
                    var copy = profile
                    copy.enabled = generation.schemeConfirmed || schemeTest == true
                    let added = model.add(copy)
                    StatusPillCenter.shared.flash("Added \(added.name)")
                    onAdded(added)
                } label: {
                    Label("Add to My Apps", systemImage: "plus.circle.fill").font(.headline)
                }
            } footer: {
                Text("AI-made profiles are added turned off until the scheme is confirmed or tested. You can edit every rule afterwards.")
            }
        } else {
            Section("Couldn't Use the Result") {
                ForEach(generation.errors) { issue in
                    Label("\(issue.path): \(issue.message)", systemImage: "xmark.octagon.fill").foregroundStyle(.red).font(.footnote)
                }
                Text("Try describing the app differently, or use another assistant.").font(.footnote)
            }
        }
    }

    private func generate() async {
        generating = true
        error = nil
        generation = nil
        generated = nil
        schemeTest = nil
        defer { generating = false }
        do {
            let result = try await AIService.generate(description: description)
            generation = result
            // Re-validate locally with this app's engine before showing it.
            let json = String(decoding: (try? JSON.encoder.encode(result.profile)) ?? Data(), as: UTF8.self)
            generated = model.engine.validate(json: json)
        } catch {
            self.error = error.localizedDescription
        }
    }
}
