import Foundation

/// What happens to the Safari tab after the app opens.
enum AfterSwap: String, Codable, CaseIterable, Hashable {
    case auto, back, close, stay

    var label: String {
        switch self {
        case .auto: return "Go back, or close the tab"
        case .back: return "Go back"
        case .close: return "Close the tab"
        case .stay: return "Leave it"
        }
    }
}

struct GlobalSettings: Codable, Hashable {
    var defaultFallback: RouteFallback = .next
    var afterSwap: AfterSwap = .auto
    var defaultTrigger: SwapTrigger = .standard
    var respectDecline: Bool = true
    var converterTimeoutMs: Int = 100

    init() {}

    private enum CodingKeys: String, CodingKey { case defaultFallback, afterSwap, defaultTrigger, respectDecline, converterTimeoutMs }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        defaultFallback = try c.decodeIfPresent(RouteFallback.self, forKey: .defaultFallback) ?? .next
        afterSwap = try c.decodeIfPresent(AfterSwap.self, forKey: .afterSwap) ?? .auto
        defaultTrigger = try c.decodeIfPresent(SwapTrigger.self, forKey: .defaultTrigger) ?? .standard
        respectDecline = try c.decodeIfPresent(Bool.self, forKey: .respectDecline) ?? true
        converterTimeoutMs = try c.decodeIfPresent(Int.self, forKey: .converterTimeoutMs) ?? 100
    }
}

/// The file in the App Group that the Safari extension reads.
struct SharedConfiguration: Codable, Hashable {
    var formatVersion: Int = 1
    /// Goes up on every save. The extension reloads when it changes.
    var version: Int = 0
    var updatedAt: String = ISO8601DateFormatter().string(from: Date())
    var enabled: Bool = true
    var settings: GlobalSettings = GlobalSettings()
    var profiles: [RoutingProfile] = []

    init() {}

    private enum CodingKeys: String, CodingKey { case formatVersion, version, updatedAt, enabled, settings, profiles }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        formatVersion = try c.decodeIfPresent(Int.self, forKey: .formatVersion) ?? 1
        version = try c.decodeIfPresent(Int.self, forKey: .version) ?? 0
        updatedAt = try c.decodeIfPresent(String.self, forKey: .updatedAt) ?? ISO8601DateFormatter().string(from: Date())
        enabled = try c.decodeIfPresent(Bool.self, forKey: .enabled) ?? true
        settings = try c.decodeIfPresent(GlobalSettings.self, forKey: .settings) ?? GlobalSettings()
        // One broken profile must not lose the others.
        var decoded: [RoutingProfile] = []
        if var list = try? c.nestedUnkeyedContainer(forKey: .profiles) {
            while !list.isAtEnd {
                if let profile = try? list.decode(RoutingProfile.self) {
                    decoded.append(profile)
                } else if (try? list.decode(JSONValue.self)) == nil {
                    break
                }
            }
        }
        profiles = decoded
    }
}

/// Written by the extension's native handler so the app can show whether the extension is running.
struct ExtensionHeartbeat: Codable, Hashable {
    var lastSeen: String
    var configVersion: Int
    var coreVersion: String
    var appGroup: String

    var lastSeenDate: Date? { ISO8601DateFormatter().date(from: lastSeen) }
}
