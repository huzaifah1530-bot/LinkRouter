import SwiftUI

/// Edits a JavaScript converter and runs it against a test link.
struct ConverterEditorView: View {
    @Binding var profile: RoutingProfile
    let converterID: String

    var body: some View {
        if let index = profile.converters.firstIndex(where: { $0.id == converterID }) {
            ConverterForm(profile: $profile, converter: $profile.converters[index])
        } else {
            ContentUnavailableView("Converter Removed", systemImage: "trash")
        }
    }
}

private struct ConverterForm: View {
    @Environment(AppModel.self) private var model
    @Binding var profile: RoutingProfile
    @Binding var converter: Converter

    @State private var testURL = ""
    @State private var result: CodeRunResult?
    @State private var showCode = true

    var body: some View {
        Form {
            Section {
                TextField("Name", text: $converter.name)
                TextField("What it does", text: Binding(get: { converter.description ?? "" }, set: { converter.description = $0.isEmpty ? nil : $0 }), axis: .vertical)
                Toggle("On", isOn: $converter.enabled)
            }

            Section {
                CodeEditor(text: $converter.code)
                    .frame(minHeight: 280)
                    .listRowInsets(EdgeInsets())
            } header: {
                Text("JavaScript")
            } footer: {
                Text("Define function convert(url, ctx) and return the app URL, or null to fall back. Runs in a sandbox: no internet, storage or timers, and stopped after \(model.settings.converterTimeoutMs) ms. URL and URLSearchParams are available. Output must use \(profile.allSchemes.map { "\($0)://" }.joined(separator: " or ")).")
            }

            Section {
                TextField("https://\(profile.domains.first ?? "example.com")/…", text: $testURL)
                    .font(.footnote.monospaced())
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                Button {
                    run()
                } label: {
                    Label("Run", systemImage: "play.fill")
                }
                .disabled(testURL.isEmpty)
                if let result {
                    if result.ok {
                        LabeledContent("Returns") {
                            Text(result.value?.stringValue ?? "null").font(.footnote.monospaced()).textSelection(.enabled)
                        }
                        if let value = result.value?.stringValue, !value.isEmpty {
                            Button("Open Result") { SchemeTester.open(value) }
                        }
                    } else {
                        Label(result.error ?? "Error", systemImage: "xmark.octagon.fill").foregroundStyle(.red).font(.footnote)
                    }
                    ForEach(Array((result.logs ?? []).enumerated()), id: \.offset) { item in
                        Text(item.element).font(.caption.monospaced()).foregroundStyle(.secondary)
                    }
                }
            } header: {
                Text("Test")
            } footer: {
                Text("Captures from a rule's pattern aren't available here; use Try It on a rule that uses this converter for that.")
            }

            Section("Used By") {
                let users = profile.swaps.filter { $0.output.type == .converter && $0.output.converterId == converter.id }
                if users.isEmpty {
                    Text("No rule uses this converter yet. Pick it under “Opens” in a rule.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                ForEach(users) { Text($0.name) }
            }
        }
        .navigationTitle(converter.name)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            if testURL.isEmpty {
                testURL = converter.examples?.first?.input ?? "https://\(profile.domains.first ?? "example.com")/"
            }
        }
    }

    private func run() {
        result = model.engine.runConverter(code: converter.code, url: testURL.trimmingCharacters(in: .whitespaces), captures: [:])
    }
}
