import Foundation

// Swift mirror of the routing profile schema (shared/src/schema/profile.ts, schemaVersion 2).
// The TypeScript schema is the source of truth: every profile is validated by
// the JavaScript core before it's saved or routed. Decoders here are lenient and
// fill in the same defaults so catalogue and imported JSON decode cleanly.

struct RoutingProfile: Codable, Identifiable, Hashable {
    static let currentSchemaVersion = 2

    var schemaVersion: Int = RoutingProfile.currentSchemaVersion
    var id: String
    var name: String
    var description: String?
    var enabled: Bool = true
    var app: AppInfo
    var domains: [String]
    var swaps: [Swap] = []
    var converters: [Converter] = []
    var ordering: SwapOrdering = .specificity
    var shouldSwap: String?
    var fallback: RouteFallback?
    var metadata: ProfileMetadata = ProfileMetadata()
    var extensions: [String: JSONValue]?

    init(id: String, name: String, app: AppInfo, domains: [String], swaps: [Swap] = [], converters: [Converter] = []) {
        self.id = id
        self.name = name
        self.app = app
        self.domains = domains
        self.swaps = swaps
        self.converters = converters
    }

    private enum CodingKeys: String, CodingKey {
        case schemaVersion, id, name, description, enabled, app, domains, swaps, converters, ordering, shouldSwap, fallback, metadata, extensions
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        schemaVersion = try c.decodeIfPresent(Int.self, forKey: .schemaVersion) ?? RoutingProfile.currentSchemaVersion
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        description = try c.decodeIfPresent(String.self, forKey: .description)
        enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? true
        app = try c.decode(AppInfo.self, forKey: .app)
        domains = try c.decodeIfPresent([String].self, forKey: .domains) ?? []
        swaps = try c.decodeIfPresent([Swap].self, forKey: .swaps) ?? []
        converters = try c.decodeIfPresent([Converter].self, forKey: .converters) ?? []
        ordering = try c.decodeIfPresent(SwapOrdering.self, forKey: .ordering) ?? .specificity
        shouldSwap = try c.decodeIfPresent(String.self, forKey: .shouldSwap)
        fallback = try c.decodeIfPresent(RouteFallback.self, forKey: .fallback)
        metadata = try c.decodeIfPresent(ProfileMetadata.self, forKey: .metadata) ?? ProfileMetadata()
        extensions = try c.decodeIfPresent([String: JSONValue].self, forKey: .extensions)
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(schemaVersion, forKey: .schemaVersion)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        if let description, !description.isEmpty { try c.encode(description, forKey: .description) }
        try c.encode(enabled, forKey: .enabled)
        try c.encode(app, forKey: .app)
        try c.encode(domains, forKey: .domains)
        try c.encode(swaps, forKey: .swaps)
        try c.encode(converters, forKey: .converters)
        try c.encode(ordering, forKey: .ordering)
        if let shouldSwap, !shouldSwap.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { try c.encode(shouldSwap, forKey: .shouldSwap) }
        try c.encodeIfPresent(fallback, forKey: .fallback)
        try c.encode(metadata, forKey: .metadata)
        try c.encodeIfPresent(extensions, forKey: .extensions)
    }

    var allSchemes: [String] { [app.scheme] + app.extraSchemes }
    var enabledSwapCount: Int { swaps.filter(\.enabled).count }
    var enabledConverterCount: Int { converters.filter(\.enabled).count }
}

enum SwapOrdering: String, Codable, CaseIterable, Hashable {
    case specificity
    case manual
}

struct AppInfo: Codable, Hashable {
    var scheme: String
    var extraSchemes: [String] = []
    var bundleIdentifier: String?
    var iconURL: String?
    var symbol: String?
    var color: String?
    var category: String?

    init(scheme: String, extraSchemes: [String] = [], bundleIdentifier: String? = nil, symbol: String? = nil, color: String? = nil, category: String? = nil) {
        self.scheme = scheme
        self.extraSchemes = extraSchemes
        self.bundleIdentifier = bundleIdentifier
        self.symbol = symbol
        self.color = color
        self.category = category
    }

    private enum CodingKeys: String, CodingKey { case scheme, extraSchemes, bundleIdentifier, iconURL, symbol, color, category }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        scheme = try c.decode(String.self, forKey: .scheme)
        extraSchemes = try c.decodeIfPresent([String].self, forKey: .extraSchemes) ?? []
        bundleIdentifier = try c.decodeIfPresent(String.self, forKey: .bundleIdentifier)
        iconURL = try c.decodeIfPresent(String.self, forKey: .iconURL)
        symbol = try c.decodeIfPresent(String.self, forKey: .symbol)
        color = try c.decodeIfPresent(String.self, forKey: .color)
        category = try c.decodeIfPresent(String.self, forKey: .category)
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(scheme, forKey: .scheme)
        try c.encode(extraSchemes, forKey: .extraSchemes)
        if let bundleIdentifier, !bundleIdentifier.isEmpty { try c.encode(bundleIdentifier, forKey: .bundleIdentifier) }
        if let iconURL, !iconURL.isEmpty { try c.encode(iconURL, forKey: .iconURL) }
        try c.encodeIfPresent(symbol, forKey: .symbol)
        try c.encodeIfPresent(color, forKey: .color)
        try c.encodeIfPresent(category, forKey: .category)
    }
}

// MARK: - Swaps

struct Swap: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var enabled: Bool = true
    var domains: [String]?
    var match: SwapMatch
    var conditions: [SwapCondition] = []
    var output: SwapOutput
    var priority: Int = 0
    var trigger: SwapTrigger = .standard
    var shouldSwap: String?
    var fallback: RouteFallback?
    var notes: String?

    init(id: String, name: String, match: SwapMatch, output: SwapOutput) {
        self.id = id
        self.name = name
        self.match = match
        self.output = output
    }

    private enum CodingKeys: String, CodingKey { case id, name, enabled, domains, match, conditions, output, priority, trigger, shouldSwap, fallback, notes }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? true
        domains = try c.decodeIfPresent([String].self, forKey: .domains)
        match = try c.decode(SwapMatch.self, forKey: .match)
        conditions = try c.decodeIfPresent([SwapCondition].self, forKey: .conditions) ?? []
        output = try c.decode(SwapOutput.self, forKey: .output)
        priority = try c.decodeIfPresent(Int.self, forKey: .priority) ?? 0
        trigger = try c.decodeIfPresent(SwapTrigger.self, forKey: .trigger) ?? .standard
        shouldSwap = try c.decodeIfPresent(String.self, forKey: .shouldSwap)
        fallback = try c.decodeIfPresent(RouteFallback.self, forKey: .fallback)
        notes = try c.decodeIfPresent(String.self, forKey: .notes)
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        try c.encode(enabled, forKey: .enabled)
        if let domains, !domains.isEmpty { try c.encode(domains, forKey: .domains) }
        try c.encode(match, forKey: .match)
        try c.encode(conditions, forKey: .conditions)
        try c.encode(output, forKey: .output)
        try c.encode(priority, forKey: .priority)
        try c.encode(trigger, forKey: .trigger)
        if let shouldSwap, !shouldSwap.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { try c.encode(shouldSwap, forKey: .shouldSwap) }
        try c.encodeIfPresent(fallback, forKey: .fallback)
        if let notes, !notes.isEmpty { try c.encode(notes, forKey: .notes) }
    }
}

enum SwapTrigger: String, Codable, CaseIterable, Hashable {
    /// Swap when you arrive at this swap from anywhere else.
    case standard = "default"
    /// Swap whenever the page changes.
    case everyChange
}

struct SwapMatch: Codable, Hashable {
    enum Kind: String, Codable, CaseIterable, Hashable {
        case path, wildcard, regex, exact, domain
    }

    var type: Kind
    var pattern: String?
    var url: String?
    var flags: String?
    var caseSensitive: Bool?

    static func path(_ pattern: String) -> SwapMatch { SwapMatch(type: .path, pattern: pattern) }

    init(type: Kind, pattern: String? = nil, url: String? = nil, flags: String? = nil, caseSensitive: Bool? = nil) {
        self.type = type
        self.pattern = pattern
        self.url = url
        self.flags = flags
        self.caseSensitive = caseSensitive
    }

    private enum CodingKeys: String, CodingKey { case type, pattern, url, flags, caseSensitive }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(type, forKey: .type)
        switch type {
        case .path, .wildcard:
            try c.encode(pattern ?? "", forKey: .pattern)
            try c.encodeIfPresent(caseSensitive, forKey: .caseSensitive)
        case .regex:
            try c.encode(pattern ?? "", forKey: .pattern)
            if let flags, !flags.isEmpty { try c.encode(flags, forKey: .flags) }
        case .exact:
            try c.encode(url ?? "", forKey: .url)
        case .domain:
            break
        }
    }

    /// Text shown in lists, e.g. "/watch?v={id}".
    var summary: String {
        switch type {
        case .path, .wildcard, .regex: return pattern ?? ""
        case .exact: return url ?? ""
        case .domain: return "Any page"
        }
    }

    /// The editable text for the current type.
    var text: String {
        get { type == .exact ? (url ?? "") : (pattern ?? "") }
        set {
            if type == .exact { url = newValue } else { pattern = newValue }
        }
    }
}

struct SwapCondition: Codable, Hashable, Identifiable {
    enum Kind: String, Codable, CaseIterable, Hashable { case query, path, host }

    var localID = UUID()
    var type: Kind
    var name: String?
    var op: String
    var value: String?

    var id: UUID { localID }

    init(type: Kind, name: String? = nil, op: String, value: String? = nil) {
        self.type = type
        self.name = name
        self.op = op
        self.value = value
    }

    private enum CodingKeys: String, CodingKey { case type, name, op, value }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        type = try c.decode(Kind.self, forKey: .type)
        name = try c.decodeIfPresent(String.self, forKey: .name)
        op = try c.decode(String.self, forKey: .op)
        value = try c.decodeIfPresent(String.self, forKey: .value)
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(type, forKey: .type)
        if type == .query { try c.encode(name ?? "", forKey: .name) }
        try c.encode(op, forKey: .op)
        try c.encodeIfPresent(value, forKey: .value)
    }

    static func == (lhs: SwapCondition, rhs: SwapCondition) -> Bool {
        lhs.type == rhs.type && lhs.name == rhs.name && lhs.op == rhs.op && lhs.value == rhs.value
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(type)
        hasher.combine(name)
        hasher.combine(op)
        hasher.combine(value)
    }

    static func operators(for kind: Kind) -> [String] {
        switch kind {
        case .query: return ["exists", "absent", "equals", "notEquals", "matches"]
        case .path: return ["matches", "notMatches"]
        case .host: return ["equals", "notEquals"]
        }
    }
}

struct SwapOutput: Codable, Hashable {
    enum Kind: String, Codable, CaseIterable, Hashable { case template, converter }

    var type: Kind
    var template: String?
    var converterId: String?

    static func template(_ value: String) -> SwapOutput { SwapOutput(type: .template, template: value) }
    static func converter(_ id: String) -> SwapOutput { SwapOutput(type: .converter, converterId: id) }

    init(type: Kind, template: String? = nil, converterId: String? = nil) {
        self.type = type
        self.template = template
        self.converterId = converterId
    }

    private enum CodingKeys: String, CodingKey { case type, template, converterId }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(type, forKey: .type)
        switch type {
        case .template: try c.encode(template ?? "", forKey: .template)
        case .converter: try c.encode(converterId ?? "", forKey: .converterId)
        }
    }

    var summary: String {
        switch type {
        case .template: return template ?? ""
        case .converter: return "JavaScript: \(converterId ?? "?")"
        }
    }
}

struct RouteFallback: Codable, Hashable {
    enum Kind: String, Codable, CaseIterable, Hashable { case next, stay, swap, url }

    var type: Kind
    var swapId: String?
    var template: String?

    static let next = RouteFallback(type: .next)
    static let stay = RouteFallback(type: .stay)

    init(type: Kind, swapId: String? = nil, template: String? = nil) {
        self.type = type
        self.swapId = swapId
        self.template = template
    }

    private enum CodingKeys: String, CodingKey { case type, swapId, template }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(type, forKey: .type)
        switch type {
        case .swap: try c.encode(swapId ?? "", forKey: .swapId)
        case .url: try c.encode(template ?? "", forKey: .template)
        case .next, .stay: break
        }
    }

    var label: String {
        switch type {
        case .next: return "Try the next matching swap"
        case .stay: return "Stay in Safari"
        case .swap: return "Use another swap"
        case .url: return "Open another web page"
        }
    }
}

// MARK: - Converters

struct Converter: Codable, Identifiable, Hashable {
    struct Example: Codable, Hashable {
        var input: String
        var output: String?
    }

    var id: String
    var name: String
    var description: String?
    var language: String = "javascript"
    var code: String
    var enabled: Bool = true
    var contentTypes: [String]?
    var examples: [Example]?

    init(id: String, name: String, code: String) {
        self.id = id
        self.name = name
        self.code = code
    }

    private enum CodingKeys: String, CodingKey { case id, name, description, language, code, enabled, contentTypes, examples }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = try c.decode(String.self, forKey: .name)
        description = try c.decodeIfPresent(String.self, forKey: .description)
        language = try c.decodeIfPresent(String.self, forKey: .language) ?? "javascript"
        code = try c.decode(String.self, forKey: .code)
        enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? true
        contentTypes = try c.decodeIfPresent([String].self, forKey: .contentTypes)
        examples = try c.decodeIfPresent([Example].self, forKey: .examples)
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(name, forKey: .name)
        if let description, !description.isEmpty { try c.encode(description, forKey: .description) }
        try c.encode(language, forKey: .language)
        try c.encode(code, forKey: .code)
        try c.encode(enabled, forKey: .enabled)
        try c.encodeIfPresent(contentTypes, forKey: .contentTypes)
        try c.encodeIfPresent(examples, forKey: .examples)
    }

    static let starterCode = """
    // Return the app URL for this link, or null if this converter can't handle it.
    // `url` is the web address. `ctx.captures` has the values from the swap's pattern.
    function convert(url, ctx) {
      const parsed = new URL(url);
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (parts.length === 0) return null;
      return "myapp://" + parts.join("/") + parsed.search;
    }
    """

    static let starterShouldSwap = """
    // Return true to open the app, false to stay in Safari.
    // to/from: { url, swapId, captures }. from is null when you arrived from another site.
    // ctx: { sameSite, sameSwap, samePage, navigationType }
    function shouldSwap(to, from, ctx) {
      return !ctx.sameSwap;
    }
    """
}

// MARK: - Metadata

struct Evidence: Codable, Hashable {
    var claim: String
    var source: String
    var url: String?
}

struct ProfileMetadata: Codable, Hashable {
    struct Upstream: Codable, Hashable {
        var communityProfileId: String
        var version: Int
    }

    var author: String?
    var version: Int = 1
    var verified: Bool = false
    var source: String = "manual"
    var catalogueId: String?
    var upstream: Upstream?
    var createdAt: String?
    var updatedAt: String?
    var changelog: String?
    var contentTypes: [String]?
    var explanation: String?
    var limitations: [String]?
    var evidence: [Evidence]?

    init() {}

    private enum CodingKeys: String, CodingKey {
        case author, version, verified, source, catalogueId, upstream, createdAt, updatedAt, changelog, contentTypes, explanation, limitations, evidence
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        author = try c.decodeIfPresent(String.self, forKey: .author)
        version = try c.decodeIfPresent(Int.self, forKey: .version) ?? 1
        verified = try c.decodeIfPresent(Bool.self, forKey: .verified) ?? false
        source = try c.decodeIfPresent(String.self, forKey: .source) ?? "manual"
        catalogueId = try c.decodeIfPresent(String.self, forKey: .catalogueId)
        upstream = try c.decodeIfPresent(Upstream.self, forKey: .upstream)
        createdAt = try c.decodeIfPresent(String.self, forKey: .createdAt)
        updatedAt = try c.decodeIfPresent(String.self, forKey: .updatedAt)
        changelog = try c.decodeIfPresent(String.self, forKey: .changelog)
        contentTypes = try c.decodeIfPresent([String].self, forKey: .contentTypes)
        explanation = try c.decodeIfPresent(String.self, forKey: .explanation)
        limitations = try c.decodeIfPresent([String].self, forKey: .limitations)
        evidence = try c.decodeIfPresent([Evidence].self, forKey: .evidence)
    }

    var sourceLabel: String {
        switch source {
        case "catalogue": return "LinkRouter catalogue"
        case "community": return "Community"
        case "ai": return "Made with AI"
        case "import": return "Imported"
        default: return "Made by you"
        }
    }
}
