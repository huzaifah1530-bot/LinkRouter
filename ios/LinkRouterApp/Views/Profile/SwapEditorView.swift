import SwiftUI

/// Edits one swap (URL rule): what it matches, what it opens, and when.
struct SwapEditorView: View {
    @Binding var profile: RoutingProfile
    let swapID: String

    var body: some View {
        if let index = profile.swaps.firstIndex(where: { $0.id == swapID }) {
            SwapForm(profile: $profile, swap: $profile.swaps[index])
        } else {
            ContentUnavailableView("Rule Removed", systemImage: "trash")
        }
    }
}

private struct SwapForm: View {
    @Environment(AppModel.self) private var model
    @Binding var profile: RoutingProfile
    @Binding var swap: Swap

    @State private var sampleURL = ""
    @State private var preview: MatchPreview?
    @State private var outputPreview: String?
    @State private var showPatternHelp = false

    var body: some View {
        Form {
            Section {
                TextField("Name", text: $swap.name)
                Toggle("On", isOn: $swap.enabled)
            }

            matchSection
            domainsSection
            outputSection
            previewSection
            conditionsSection
            whenSection
            fallbackSection
        }
        .navigationTitle(swap.name)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            if sampleURL.isEmpty { sampleURL = defaultSample }
            refreshPreview()
        }
        .onChange(of: swap) { _, _ in refreshPreview() }
        .onChange(of: sampleURL) { _, _ in refreshPreview() }
    }

    // MARK: Matching

    private var matchSection: some View {
        Section {
            Picker("Match", selection: $swap.match.type) {
                Text("Path on This App's Sites").tag(SwapMatch.Kind.path)
                Text("Full URL with Wildcards").tag(SwapMatch.Kind.wildcard)
                Text("Regular Expression").tag(SwapMatch.Kind.regex)
                Text("Exact URL").tag(SwapMatch.Kind.exact)
                Text("Any Page").tag(SwapMatch.Kind.domain)
            }
            if swap.match.type != .domain {
                TextField(placeholder, text: $swap.match.text, axis: .vertical)
                    .font(.body.monospaced())
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
            }
            if swap.match.type == .regex {
                TextField("Flags (i, s, u)", text: Binding(get: { swap.match.flags ?? "" }, set: { swap.match.flags = $0.isEmpty ? nil : $0 }))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
            if swap.match.type == .path || swap.match.type == .wildcard {
                Toggle("Case Sensitive", isOn: Binding(get: { swap.match.caseSensitive ?? false }, set: { swap.match.caseSensitive = $0 ? true : nil }))
            }
            DisclosureGroup("Pattern Help", isExpanded: $showPatternHelp) {
                VStack(alignment: .leading, spacing: 6) {
                    help("/watch?v={id}", "path /watch with a v= parameter, saved as {id}")
                    help("/shorts/{id}", "{name} captures one part of the path")
                    help("/channel/{rest*}", "{name*} captures the rest of the path")
                    help("/*", "* matches anything (saved as {1}, {2}…)")
                    help("/watch?v={id}&t={t?}", "{name?} is an optional parameter")
                    help("/search?q=*", "the parameter must exist")
                    Text("Query parameters match in any order and extra ones are fine. The #fragment is ignored.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                .padding(.vertical, 4)
            }
        } header: {
            Text("Which Links")
        }
    }

    private func help(_ pattern: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(pattern).font(.caption.monospaced().weight(.semibold))
            Text(text).font(.caption).foregroundStyle(.secondary)
        }
    }

    private var placeholder: String {
        switch swap.match.type {
        case .path: return "/watch?v={id}"
        case .wildcard: return "https://example.com/*"
        case .regex: return "^https://example\\.com/(?<id>\\d+)"
        case .exact: return "https://example.com/page"
        case .domain: return ""
        }
    }

    private var domainsSection: some View {
        Section {
            Toggle("All of This App's Websites", isOn: Binding(
                get: { (swap.domains ?? []).isEmpty },
                set: { all in swap.domains = all ? nil : Array(profile.domains.prefix(1)) }
            ))
            if !(swap.domains ?? []).isEmpty {
                ForEach(profile.domains, id: \.self) { domain in
                    Toggle(domain, isOn: Binding(
                        get: { swap.domains?.contains(domain) ?? false },
                        set: { on in
                            var list = swap.domains ?? []
                            if on { if !list.contains(domain) { list.append(domain) } } else { list.removeAll { $0 == domain } }
                            swap.domains = list.isEmpty ? nil : list
                        }
                    ))
                    .font(.body.monospaced())
                }
            }
        } header: {
            Text("Websites")
        }
    }

    // MARK: Output

    private var outputSection: some View {
        Section {
            Picker("Opens", selection: $swap.output.type) {
                Text("App URL Template").tag(SwapOutput.Kind.template)
                Text("JavaScript Converter").tag(SwapOutput.Kind.converter)
            }
            .pickerStyle(.segmented)

            if swap.output.type == .template {
                TextField("\(profile.app.scheme)://…", text: Binding(
                    get: { swap.output.template ?? "" },
                    set: { swap.output.template = $0 }
                ), axis: .vertical)
                .font(.body.monospaced())
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                variableChips
            } else {
                if profile.converters.isEmpty {
                    Text("This app has no converters yet. Add one on the app's page.")
                        .font(.footnote).foregroundStyle(.secondary)
                } else {
                    Picker("Converter", selection: Binding(
                        get: { swap.output.converterId ?? "" },
                        set: { swap.output.converterId = $0 }
                    )) {
                        Text("Choose…").tag("")
                        ForEach(profile.converters) { Text($0.name).tag($0.id) }
                    }
                }
            }
        } header: {
            Text("Opens In \(profile.name)")
        } footer: {
            if swap.output.type == .template {
                Text("Tap a value to insert it. {path}, {query} and {url} come from the original link. Add |encode to make a value safe inside another URL, e.g. {url|encode}.")
            }
        }
    }

    private var captureNames: [String] {
        preview?.captureNames ?? []
    }

    private var variableChips: some View {
        let variables = captureNames + ["path", "pathAndQuery", "query", "host", "url|encode"]
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(variables, id: \.self) { name in
                    Button {
                        swap.output.template = (swap.output.template ?? "") + "{\(name)}"
                    } label: {
                        Text("{\(name)}")
                            .font(.caption.monospaced())
                            .padding(.horizontal, 8)
                            .padding(.vertical, 5)
                            .background(Color.accentColor.opacity(captureNames.contains(name) ? 0.22 : 0.1), in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    // MARK: Preview

    private var defaultSample: String {
        let domain = swap.domains?.first ?? profile.domains.first ?? "example.com"
        if swap.match.type == .path, let pattern = swap.match.pattern {
            let sample = pattern
                .replacingOccurrences(of: "{rest*}", with: "a/b")
                .replacingOccurrences(of: "*", with: "example")
                .replacingOccurrences(of: "?}", with: "}")
                .replacingOccurrences(of: #"\{[A-Za-z_][A-Za-z0-9_]*\}"#, with: "abc123", options: .regularExpression)
            return "https://\(domain)\(sample)"
        }
        if swap.match.type == .exact, let url = swap.match.url { return url }
        return "https://\(domain)/"
    }

    private var previewSection: some View {
        Section {
            TextField("https://…", text: $sampleURL)
                .font(.footnote.monospaced())
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
            if let preview {
                if let error = preview.error {
                    Label(error, systemImage: "xmark.octagon.fill").foregroundStyle(.red).font(.footnote)
                } else if preview.didMatch {
                    Label("Matches", systemImage: "checkmark.circle.fill").foregroundStyle(LRTheme.success)
                    ForEach((preview.captures ?? [:]).sorted(by: { $0.key < $1.key }), id: \.key) { item in
                        LabeledContent("{\(item.key)}", value: item.value).font(.footnote.monospaced())
                    }
                    if let outputPreview {
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Opens").font(.caption).foregroundStyle(.secondary)
                            Text(outputPreview).font(.footnote.monospaced()).textSelection(.enabled)
                        }
                    }
                } else {
                    Label("Doesn't match this link", systemImage: "xmark.circle").foregroundStyle(.secondary)
                }
            }
        } header: {
            Text("Try It")
        }
    }

    private func refreshPreview() {
        let url = sampleURL.trimmingCharacters(in: .whitespaces)
        guard !url.isEmpty else {
            preview = nil
            return
        }
        preview = model.engine.previewMatch(swap.match, conditions: swap.conditions, url: url)
        guard let preview, preview.didMatch else {
            outputPreview = nil
            return
        }
        switch swap.output.type {
        case .template:
            outputPreview = model.engine.previewTemplate(swap.output.template ?? "", url: url, captures: preview.captures ?? [:])
        case .converter:
            if let converter = profile.converters.first(where: { $0.id == swap.output.converterId }) {
                let result = model.engine.runConverter(code: converter.code, url: url, captures: preview.captures ?? [:])
                if result.ok {
                    outputPreview = result.value?.stringValue ?? "(nothing: the converter returned null)"
                } else {
                    outputPreview = "⚠︎ \(result.error ?? "Error")"
                }
            } else {
                outputPreview = "Choose a converter"
            }
        }
    }

    // MARK: Conditions, trigger, fallback

    private var conditionsSection: some View {
        Section {
            ForEach($swap.conditions) { $condition in
                ConditionRow(condition: $condition)
            }
            .onDelete { swap.conditions.remove(atOffsets: $0) }
            Menu {
                Button("Query Parameter") { swap.conditions.append(SwapCondition(type: .query, name: "", op: "exists")) }
                Button("Path Matches") { swap.conditions.append(SwapCondition(type: .path, op: "matches", value: "^/")) }
                Button("Host Is") { swap.conditions.append(SwapCondition(type: .host, op: "equals", value: profile.domains.first ?? "")) }
            } label: {
                Label("Add Condition", systemImage: "plus")
            }
        } header: {
            Text("Extra Conditions")
        } footer: {
            Text("Every condition must be true for this rule to run.")
        }
    }

    private var whenSection: some View {
        Section {
            Picker("Open the App", selection: $swap.trigger) {
                Text("When I Arrive at This Rule").tag(SwapTrigger.standard)
                Text("Every Time the Page Changes").tag(SwapTrigger.everyChange)
            }
            Stepper("Priority: \(swap.priority)", value: $swap.priority, in: -100...100)
            NavigationLink {
                CodeEditorScreen(
                    title: "When to Open",
                    code: Binding(get: { swap.shouldSwap ?? "" }, set: { swap.shouldSwap = $0.isEmpty ? nil : $0 }),
                    placeholder: Converter.starterShouldSwap,
                    help: "Optional JavaScript that decides whether this rule opens the app. It overrides the setting above. Cancelled prompts and “Pause on this site” still win."
                )
            } label: {
                LabeledContent("Custom Rule", value: (swap.shouldSwap ?? "").isEmpty ? "None" : "JavaScript")
            }
        } header: {
            Text("When")
        } footer: {
            Text("“When I arrive” is how iOS normally treats app links: following a link from another site opens the app, but autoplay or small changes on the same kind of page don't. Higher priority rules are checked first.")
        }
    }

    private var fallbackSection: some View {
        Section {
            FallbackPicker(title: "If It Can't Convert", fallback: $swap.fallback, swaps: profile.swaps, allowInherit: true, excludeSwapID: swap.id)
        } header: {
            Text("Fallback")
        }
    }
}

private struct ConditionRow: View {
    @Binding var condition: SwapCondition

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title).font(.subheadline.weight(.semibold))
                Spacer()
                Picker("Operator", selection: $condition.op) {
                    ForEach(SwapCondition.operators(for: condition.type), id: \.self) { Text(label(for: $0)).tag($0) }
                }
                .labelsHidden()
            }
            if condition.type == .query {
                TextField("Parameter name", text: Binding(get: { condition.name ?? "" }, set: { condition.name = $0 }))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.body.monospaced())
            }
            if needsValue {
                TextField(condition.op.contains("atches") ? "Regular expression" : "Value", text: Binding(get: { condition.value ?? "" }, set: { condition.value = $0 }))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .font(.body.monospaced())
            }
        }
        .padding(.vertical, 2)
    }

    private var title: String {
        switch condition.type {
        case .query: return "Query Parameter"
        case .path: return "Path"
        case .host: return "Host"
        }
    }

    private var needsValue: Bool { !(condition.type == .query && (condition.op == "exists" || condition.op == "absent")) }

    private func label(for op: String) -> String {
        switch op {
        case "exists": return "Exists"
        case "absent": return "Is Missing"
        case "equals": return "Is"
        case "notEquals": return "Is Not"
        case "matches": return "Matches"
        case "notMatches": return "Doesn't Match"
        default: return op
        }
    }
}
