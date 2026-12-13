import SwiftUI
import UIKit

/// Runs a link through the same engine the Safari extension uses and shows each step.
struct URLTesterView: View {
    @Environment(AppModel.self) private var model
    let profile: RoutingProfile?

    @State private var url = ""
    @State private var fromURL = ""
    @State private var ignoreTrigger = true
    @State private var decision: RouteDecision?

    var body: some View {
        Form {
            Section {
                TextField("https://…", text: $url)
                    .font(.footnote.monospaced())
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                Toggle("Ignore “When”", isOn: $ignoreTrigger)
                if !ignoreTrigger {
                    TextField("Coming from (optional)", text: $fromURL)
                        .font(.footnote.monospaced())
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                }
                Button {
                    run()
                } label: {
                    Label("Test", systemImage: "play.fill")
                }
                .disabled(url.trimmingCharacters(in: .whitespaces).isEmpty)
            } header: {
                Text("Link")
            } footer: {
                Text(profile == nil ? "Tests every app you've set up, the way Safari would." : "Tests only \(profile?.name ?? "this app"), even if it's turned off.")
            }

            if let decision {
                Section("Result") {
                    Label(decision.summary, systemImage: decision.isSwap ? "arrow.up.forward.app.fill" : "safari")
                        .foregroundStyle(decision.isSwap ? LRTheme.success : .primary)
                    if let name = decision.swapName ?? decision.match?.swapName {
                        LabeledContent("Rule", value: name)
                    }
                    if let destination = decision.destination {
                        Text(destination).font(.footnote.monospaced()).textSelection(.enabled)
                        Button("Open in App") { SchemeTester.open(destination) }
                    }
                }
                if let trace = decision.trace, !trace.isEmpty {
                    Section("Steps") {
                        ForEach(Array(trace.enumerated()), id: \.offset) { item in
                            Text(item.element).font(.footnote)
                        }
                    }
                }
            }
        }
        .navigationTitle("Try a Link")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            if url.isEmpty, let domain = profile?.domains.first { url = "https://\(domain)/" }
        }
    }

    private func run() {
        let link = url.trimmingCharacters(in: .whitespaces)
        let from = ignoreTrigger ? nil : fromURL.trimmingCharacters(in: .whitespaces)
        if let profile {
            decision = model.engine.test(profile: profile, url: link, fromURL: from, force: ignoreTrigger)
        } else {
            decision = model.engine.route(configuration: model.configuration, url: link, fromURL: from, force: ignoreTrigger)
        }
    }
}
