import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Import profiles from pasted JSON (e.g. from another AI assistant) or a file.
/// Everything is validated before it's added, and imported apps start turned off.
struct ImportView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(AppModel.self) private var model
    @Environment(AppRouter.self) private var router

    @State private var text: String
    @State private var report: ImportReport?
    @State private var showFilePicker = false

    init(initialText: String = "") {
        _text = State(initialValue: initialText)
    }

    private var validCount: Int { report?.results.filter(\.ok).count ?? 0 }

    var body: some View {
        Form {
            Section {
                TextEditor(text: $text)
                    .font(.footnote.monospaced())
                    .frame(minHeight: 180)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                HStack {
                    Button {
                        text = UIPasteboard.general.string ?? ""
                        check()
                    } label: {
                        Label("Paste", systemImage: "doc.on.clipboard")
                    }
                    Spacer()
                    Button {
                        showFilePicker = true
                    } label: {
                        Label("Choose File", systemImage: "folder")
                    }
                }
                .buttonStyle(.borderless)
            } header: {
                Text("Profile JSON")
            } footer: {
                Text("Paste the JSON an assistant gave you, or a file exported from LinkRouter. Markdown code fences are fine.")
            }

            if let report {
                if let error = report.error {
                    Section { Label(error, systemImage: "xmark.octagon.fill").foregroundStyle(.red) }
                }
                ForEach(Array(report.results.enumerated()), id: \.offset) { item in
                    ImportResultSection(result: item.element)
                }
            }
        }
        .navigationTitle("Import")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button(validCount > 1 ? "Add \(validCount)" : "Add") { add() }.disabled(validCount == 0)
            }
        }
        .onChange(of: text) { _, _ in check() }
        .onAppear { if !text.isEmpty { check() } }
        .fileImporter(isPresented: $showFilePicker, allowedContentTypes: [.json, .plainText, .data]) { result in
            guard case .success(let url) = result else { return }
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            if let contents = try? String(contentsOf: url, encoding: .utf8) { text = contents }
        }
    }

    private func check() {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        report = trimmed.isEmpty ? nil : model.engine.parseImport(trimmed)
    }

    private func add() {
        guard let report else { return }
        let added = model.addImported(report.results, source: "import")
        StatusPillCenter.shared.flash(added.count == 1 ? "Added \(added[0].name), turned off" : "Added \(added.count) apps, turned off")
        dismiss()
        if let first = added.first { router.openProfileID = first.id }
    }
}

private struct ImportResultSection: View {
    let result: ValidationReport

    var body: some View {
        Section {
            if let profile = result.profile {
                HStack(spacing: 12) {
                    AppIconView(profile: profile, size: 40)
                    VStack(alignment: .leading) {
                        Text(profile.name).font(.headline)
                        Text("\(profile.app.scheme):// · \(profile.domains.joined(separator: ", "))")
                            .font(.footnote).foregroundStyle(.secondary).lineLimit(2)
                    }
                }
                LabeledContent("URL Rules", value: "\(profile.swaps.count)")
                if !profile.converters.isEmpty {
                    LabeledContent("JavaScript Converters", value: "\(profile.converters.count)")
                }
            }
            if let from = result.migratedFrom {
                Label("Upgraded from format version \(from)", systemImage: "arrow.up.circle").font(.footnote)
            }
            ForEach(result.notes ?? [], id: \.self) { Label($0, systemImage: "info.circle").font(.footnote) }
            ForEach(result.errors) { issue in
                Label("\(issue.path): \(issue.message)", systemImage: "xmark.octagon.fill").foregroundStyle(.red).font(.footnote)
            }
            ForEach(result.warnings) { issue in
                Label(issue.message, systemImage: "exclamationmark.triangle.fill").foregroundStyle(LRTheme.warning).font(.footnote)
            }
        } header: {
            Text(result.ok ? "Ready to Add" : "Can't Add")
        }
    }
}
