import SwiftUI
import UIKit

/// One app's settings: websites, swaps (URL rules), converters, fallback and sharing.
struct ProfileDetailView: View {
    @Environment(AppModel.self) private var model
    let profileID: String

    var body: some View {
        if let binding = model.binding(for: profileID) {
            ProfileEditor(profile: binding)
        } else {
            ContentUnavailableView("App Removed", systemImage: "trash", description: Text("This app is no longer in your list."))
        }
    }
}

private struct ProfileEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Binding var profile: RoutingProfile

    @State private var newDomain = ""
    @State private var schemeTest: Bool?
    @State private var showDeleteConfirm = false
    @State private var showPublish = false
    @State private var showExplain = false
    @State private var report: ValidationReport?

    var body: some View {
        List {
            headerSection
            validationSection
            domainsSection
            swapsSection
            convertersSection
            fallbackSection
            toolsSection
            infoSection
            dangerSection
        }
        .listStyle(.insetGrouped)
        .navigationTitle(profile.name)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    ShareLink(item: exportJSON, preview: SharePreview("\(profile.name).linkrouter.json")) {
                        Label("Share JSON", systemImage: "square.and.arrow.up")
                    }
                    Button {
                        UIPasteboard.general.string = exportJSON
                        StatusPillCenter.shared.flash("Copied")
                    } label: {
                        Label("Copy JSON", systemImage: "doc.on.doc")
                    }
                    Button {
                        showPublish = true
                    } label: {
                        Label("Publish to Community", systemImage: "globe")
                    }
                    Button {
                        showExplain = true
                    } label: {
                        Label("Explain with AI", systemImage: "sparkles")
                    }
                } label: {
                    Image(systemName: "ellipsis.circle")
                }
            }
        }
        .sheet(isPresented: $showPublish) {
            NavigationStack { PublishView(profile: profile) }
        }
        .sheet(isPresented: $showExplain) {
            NavigationStack { ExplainView(profile: profile) }
        }
        .confirmationDialog("Delete \(profile.name)?", isPresented: $showDeleteConfirm, titleVisibility: .visible) {
            Button("Delete App", role: .destructive) {
                let id = profile.id
                dismiss()
                model.remove(id: id)
            }
        } message: {
            Text("Its links will open in Safari again.")
        }
        .task(id: profile) {
            report = model.validate(profile)
        }
    }

    private var exportJSON: String {
        String(decoding: (try? JSON.prettyEncoder.encode(profile)) ?? Data(), as: UTF8.self)
    }

    // MARK: Sections

    private var headerSection: some View {
        Section {
            HStack(spacing: 14) {
                AppIconView(profile: profile, size: 60)
                VStack(alignment: .leading, spacing: 4) {
                    TextField("Name", text: $profile.name)
                        .font(.title3.weight(.bold))
                    Text("\(profile.app.scheme)://")
                        .font(.subheadline.monospaced())
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.vertical, 4)

            Toggle("Open Links in \(profile.name)", isOn: $profile.enabled)

            LabeledContent("URL Rules", value: "\(profile.swaps.count)")
            LabeledContent("Converters", value: "\(profile.converters.count)")

            NavigationLink {
                AppInfoEditor(profile: $profile)
            } label: {
                Text("Scheme, Bundle ID and Icon")
            }

            Button {
                SchemeTester.test(scheme: profile.app.scheme) { schemeTest = $0 }
            } label: {
                Label("Test \(profile.app.scheme)://", systemImage: "play.circle")
            }
            if let schemeTest {
                Label(schemeTest ? "The app opened" : "No installed app answered \(profile.app.scheme)://",
                      systemImage: schemeTest ? "checkmark.circle.fill" : "xmark.circle.fill")
                    .foregroundStyle(schemeTest ? LRTheme.success : .red)
            }
        }
    }

    @ViewBuilder
    private var validationSection: some View {
        if let report, !report.errors.isEmpty || !report.warnings.isEmpty {
            Section {
                ForEach(report.errors) { issue in
                    Label(issue.message, systemImage: "xmark.octagon.fill")
                        .foregroundStyle(.red)
                        .font(.subheadline)
                }
                ForEach(report.warnings) { issue in
                    Label(issue.message, systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(LRTheme.warning)
                        .font(.subheadline)
                }
            } footer: {
                if !report.errors.isEmpty {
                    Text("This app won't open any links until the problems in red are fixed.")
                }
            }
        }
    }

    private var domainsSection: some View {
        Section {
            ForEach(profile.domains, id: \.self) { domain in
                Text(domain).font(.body.monospaced())
            }
            .onDelete { profile.domains.remove(atOffsets: $0) }
            HStack {
                TextField("Add website, e.g. example.com", text: $newDomain)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .onSubmit(addDomain)
                Button("Add", action: addDomain).disabled(cleanDomain.isEmpty)
            }
        } header: {
            Text("Websites")
        } footer: {
            Text("www., m. and mobile. are included automatically. Use *.example.com for every subdomain.")
        }
    }

    private var cleanDomain: String {
        var d = newDomain.trimmingCharacters(in: .whitespaces).lowercased()
        for prefix in ["https://", "http://", "www."] where d.hasPrefix(prefix) { d.removeFirst(prefix.count) }
        return String(d.split(separator: "/").first ?? "")
    }

    private func addDomain() {
        let d = cleanDomain
        guard !d.isEmpty, !profile.domains.contains(d) else { return }
        profile.domains.append(d)
        newDomain = ""
    }

    private var swapsSection: some View {
        Section {
            ForEach($profile.swaps) { $swap in
                NavigationLink {
                    SwapEditorView(profile: $profile, swapID: swap.id)
                } label: {
                    SwapRow(swap: swap)
                }
                .swipeActions(edge: .leading) {
                    Button {
                        swap.enabled.toggle()
                    } label: {
                        Label(swap.enabled ? "Turn Off" : "Turn On", systemImage: swap.enabled ? "pause" : "play")
                    }
                    .tint(swap.enabled ? .gray : LRTheme.success)
                }
                .swipeActions(edge: .trailing) {
                    Button(role: .destructive) {
                        profile.swaps.removeAll { $0.id == swap.id }
                    } label: {
                        Label("Delete", systemImage: "trash")
                    }
                    Button {
                        duplicate(swap)
                    } label: {
                        Label("Duplicate", systemImage: "plus.square.on.square")
                    }
                    .tint(.indigo)
                }
            }
            .onMove { source, destination in
                profile.swaps.move(fromOffsets: source, toOffset: destination)
                // Reordering means the list order should decide which swap wins.
                profile.ordering = .manual
            }

            Button {
                addSwap()
            } label: {
                Label("Add URL Rule", systemImage: "plus")
            }
        } header: {
            HStack {
                Text("URL Rules")
                Spacer()
                EditButton().font(.caption).textCase(nil)
            }
        } footer: {
            Text(profile.ordering == .manual
                 ? "The first matching rule in this list wins."
                 : "The most specific matching rule wins. Reorder to choose the order yourself.")
        }
    }

    private func addSwap() {
        let id = uniqueSwapID("rule")
        let template = "\(profile.app.scheme)://{pathAndQuery}"
        profile.swaps.append(Swap(id: id, name: "New Rule", match: .path("/*"), output: .template(template)))
    }

    private func duplicate(_ swap: Swap) {
        var copy = swap
        copy.id = uniqueSwapID(swap.id)
        copy.name = "\(swap.name) Copy"
        if let index = profile.swaps.firstIndex(where: { $0.id == swap.id }) {
            profile.swaps.insert(copy, at: index + 1)
        } else {
            profile.swaps.append(copy)
        }
    }

    private func uniqueSwapID(_ base: String) -> String {
        let taken = Set(profile.swaps.map(\.id))
        if !taken.contains(base) { return base }
        var n = 2
        while taken.contains("\(base)-\(n)") { n += 1 }
        return "\(base)-\(n)"
    }

    private var convertersSection: some View {
        Section {
            ForEach($profile.converters) { $converter in
                NavigationLink {
                    ConverterEditorView(profile: $profile, converterID: converter.id)
                } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack {
                            Text(converter.name)
                            if !converter.enabled { Badge(text: "Off") }
                        }
                        Text(usage(of: converter))
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .onDelete { offsets in
                profile.converters.remove(atOffsets: offsets)
            }
            Button {
                addConverter()
            } label: {
                Label("Add JavaScript Converter", systemImage: "chevron.left.forwardslash.chevron.right")
            }
        } header: {
            Text("Converters")
        } footer: {
            Text("Converters are small JavaScript functions for links a simple template can't handle. They run on this iPhone in a sandbox with no internet access.")
        }
    }

    private func usage(of converter: Converter) -> String {
        let users = profile.swaps.filter { $0.output.type == .converter && $0.output.converterId == converter.id }.map(\.name)
        return users.isEmpty ? "Not used by any rule" : "Used by " + users.joined(separator: ", ")
    }

    private func addConverter() {
        let taken = Set(profile.converters.map(\.id))
        var id = "converter"
        var n = 2
        while taken.contains(id) { id = "converter-\(n)"; n += 1 }
        let code = Converter.starterCode.replacingOccurrences(of: "myapp://", with: "\(profile.app.scheme)://")
        profile.converters.append(Converter(id: id, name: "New Converter", code: code))
    }

    private var fallbackSection: some View {
        Section {
            FallbackPicker(title: "If a Link Can't Be Converted", fallback: $profile.fallback, swaps: profile.swaps, allowInherit: true)
            Picker("Rule Order", selection: $profile.ordering) {
                Text("Most Specific First").tag(SwapOrdering.specificity)
                Text("List Order").tag(SwapOrdering.manual)
            }
            NavigationLink {
                CodeEditorScreen(
                    title: "When to Open (All Rules)",
                    code: Binding(get: { profile.shouldSwap ?? "" }, set: { profile.shouldSwap = $0.isEmpty ? nil : $0 }),
                    placeholder: Converter.starterShouldSwap,
                    help: "Optional. Decides whether a matching link opens the app. Leave empty to use the default: open the app when you arrive from somewhere else, not while you stay on the same rule."
                )
            } label: {
                LabeledContent("When to Open", value: (profile.shouldSwap ?? "").isEmpty ? "Default" : "Custom JavaScript")
            }
        } header: {
            Text("Behaviour")
        }
    }

    private var toolsSection: some View {
        Section("Test") {
            NavigationLink {
                URLTesterView(profile: profile)
            } label: {
                Label("Try a Link", systemImage: "testtube.2")
            }
        }
    }

    @ViewBuilder
    private var infoSection: some View {
        Section("About This Profile") {
            LabeledContent("Source", value: profile.metadata.sourceLabel)
            if let author = profile.metadata.author { LabeledContent("Author", value: author) }
            LabeledContent("Version", value: "\(profile.metadata.version)")
            LabeledContent("Verified", value: profile.metadata.verified ? "Yes" : "Not yet")
            if let bundle = profile.app.bundleIdentifier { LabeledContent("Bundle ID", value: bundle) }
            ForEach(profile.metadata.limitations ?? [], id: \.self) { item in
                Label(item, systemImage: "info.circle").font(.footnote)
            }
            ForEach(profile.metadata.evidence ?? [], id: \.self) { item in
                VStack(alignment: .leading, spacing: 2) {
                    Text(item.claim).font(.footnote)
                    Text(item.source == "ai" ? "Suggested by AI, not confirmed" : item.source.capitalized)
                        .font(.caption2)
                        .foregroundStyle(item.source == "ai" ? LRTheme.warning : .secondary)
                }
            }
        }
    }

    private var dangerSection: some View {
        Section {
            Button("Delete App", role: .destructive) { showDeleteConfirm = true }
        }
    }
}

private struct SwapRow: View {
    let swap: Swap

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 6) {
                Text(swap.name).foregroundStyle(swap.enabled ? .primary : .secondary)
                if !swap.enabled { Badge(text: "Off") }
                if swap.output.type == .converter { Badge(text: "JS", color: .purple) }
                if swap.priority != 0 { Badge(text: "Priority \(swap.priority)", color: .blue) }
            }
            Text(swap.match.summary)
                .font(.footnote.monospaced())
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Text("→ " + swap.output.summary)
                .font(.footnote.monospaced())
                .foregroundStyle(.secondary)
                .lineLimit(1)
        }
        .padding(.vertical, 2)
    }
}

/// Scheme, extra schemes, bundle ID and icon.
private struct AppInfoEditor: View {
    @Binding var profile: RoutingProfile
    @State private var extraText = ""

    var body: some View {
        Form {
            Section {
                TextField("Scheme", text: Binding(
                    get: { profile.app.scheme },
                    set: { profile.app.scheme = $0.lowercased().replacingOccurrences(of: "://", with: "").trimmingCharacters(in: .whitespaces) }
                ))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .font(.body.monospaced())
                TextField("Other schemes, comma separated", text: $extraText)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .onSubmit(saveExtras)
            } header: {
                Text("URL Schemes")
            } footer: {
                Text("Rules may only open URLs that use these schemes.")
            }
            Section {
                TextField("Bundle ID", text: Binding(
                    get: { profile.app.bundleIdentifier ?? "" },
                    set: { profile.app.bundleIdentifier = $0.isEmpty ? nil : $0 }
                ))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                TextField("Description", text: Binding(
                    get: { profile.description ?? "" },
                    set: { profile.description = $0.isEmpty ? nil : $0 }
                ), axis: .vertical)
            } footer: {
                Text("The bundle ID is for your reference only. It doesn't affect routing.")
            }
            Section("Icon") {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 6), spacing: 12) {
                    ForEach(AppSymbols.choices, id: \.self) { item in
                        Button {
                            profile.app.symbol = item
                        } label: {
                            Image(systemName: item)
                                .frame(width: 36, height: 36)
                                .background(profile.app.symbol == item ? LRTheme.color(hex: profile.app.color).opacity(0.3) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
                        }
                        .buttonStyle(.plain)
                    }
                }
                HStack {
                    ForEach(AppSymbols.colors, id: \.self) { hex in
                        Circle()
                            .fill(LRTheme.color(hex: hex))
                            .frame(width: 26, height: 26)
                            .overlay(Circle().stroke(Color.primary, lineWidth: profile.app.color == hex ? 2 : 0))
                            .onTapGesture { profile.app.color = hex }
                    }
                }
            }
        }
        .navigationTitle("App Details")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { extraText = profile.app.extraSchemes.joined(separator: ", ") }
        .onDisappear(perform: saveExtras)
    }

    private func saveExtras() {
        profile.app.extraSchemes = extraText
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
            .filter { !$0.isEmpty && $0 != profile.app.scheme }
    }
}

/// Picks a fallback. `allowInherit` adds "Use the default" (nil).
struct FallbackPicker: View {
    let title: String
    @Binding var fallback: RouteFallback?
    let swaps: [Swap]
    var allowInherit: Bool = true
    var excludeSwapID: String? = nil

    private enum Choice: Hashable { case inherit, next, stay, swap(String), url }

    private var choice: Binding<Choice> {
        Binding(
            get: {
                guard let fallback else { return .inherit }
                switch fallback.type {
                case .next: return .next
                case .stay: return .stay
                case .swap: return .swap(fallback.swapId ?? "")
                case .url: return .url
                }
            },
            set: { value in
                switch value {
                case .inherit: fallback = nil
                case .next: fallback = .next
                case .stay: fallback = .stay
                case .swap(let id): fallback = RouteFallback(type: .swap, swapId: id)
                case .url: fallback = RouteFallback(type: .url, template: fallback?.template ?? "https://")
                }
            }
        )
    }

    var body: some View {
        Picker(title, selection: choice) {
            if allowInherit { Text("Use the Default").tag(Choice.inherit) }
            Text("Try the Next Matching Rule").tag(Choice.next)
            Text("Stay in Safari").tag(Choice.stay)
            ForEach(swaps.filter { $0.id != excludeSwapID }) { swap in
                Text("Use “\(swap.name)”").tag(Choice.swap(swap.id))
            }
            Text("Open Another Web Page").tag(Choice.url)
        }
        if fallback?.type == .url {
            TextField("https://example.org/{path}", text: Binding(
                get: { fallback?.template ?? "" },
                set: { fallback = RouteFallback(type: .url, template: $0) }
            ))
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .font(.body.monospaced())
        }
    }
}
