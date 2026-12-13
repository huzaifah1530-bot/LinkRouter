import Foundation
import Security

/// How the app and the Safari extension share data on this install.
enum SharedChannel: String, Codable, Hashable {
    case appGroup
    case keychain
    case none

    var label: String {
        switch self {
        case .appGroup: return "App Group"
        case .keychain: return "Keychain"
        case .none: return "Not connected"
        }
    }
}

/// Finds a working App Group at runtime (same approach as Hop).
///
/// Sideloading renames or replaces App Groups depending on how the app is signed:
///   1. AltStore / SideStore record the renamed groups in Info.plist (`ALTAppGroups`).
///   2. Certificate signers (rustsign, Feather, ESign, …) apply the provisioning
///      profile's entitlements, so any group in `embedded.mobileprovision` is ours.
///   3. The group set at build time (`LRAppGroupIdentifier`) and the declared default.
/// Each candidate is tested by writing to its container. The extension also checks
/// its containing app's bundle, because some tools only update the main app.
enum AppGroup {
    static let declaredGroup = "group.com.linkrouter.app"

    /// Every group this install might use, in order of preference.
    static let candidates: [String] = {
        var list: [String] = []
        for bundle in bundleURLs { list += altStoreGroups(in: bundle) }
        for bundle in bundleURLs { list += provisionedGroups(in: bundle) }
        for bundle in bundleURLs {
            if let value = NSDictionary(contentsOf: bundle.appendingPathComponent("Info.plist"))?["LRAppGroupIdentifier"] as? String,
               !value.isEmpty, !value.contains("$(") {
                list.append(value)
            }
        }
        list.append(declaredGroup)
        var seen = Set<String>()
        return list.filter { !$0.contains("*") && seen.insert($0).inserted }
    }()

    /// Groups whose container exists and can be written to. Usually zero or one.
    static let working: [(id: String, directory: URL)] = {
        candidates.compactMap { id in
            guard let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: id) else { return nil }
            let directory = container.appendingPathComponent("LinkRouter", isDirectory: true)
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            return canWrite(directory) ? (id, directory) : nil
        }
    }()

    static var isAvailable: Bool { !working.isEmpty }
    static var identifier: String { working.first?.id ?? declaredGroup }

    /// Groups listed in the provisioning profile, for diagnostics.
    static var provisioned: [String] {
        var seen = Set<String>()
        return bundleURLs.flatMap(provisionedGroups(in:)).filter { seen.insert($0).inserted }
    }

    /// The app's own Application Support folder. Used when no App Group works so the
    /// app still keeps its settings; the extension can't see this copy.
    static var localDirectory: URL {
        let base = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
            ?? FileManager.default.temporaryDirectory
        let dir = base.appendingPathComponent("LinkRouter", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    // MARK: Discovery helpers

    /// This bundle, plus the containing app when running inside the extension (App.app/PlugIns/X.appex).
    private static var bundleURLs: [URL] {
        let own = Bundle.main.bundleURL
        guard own.pathExtension == "appex" else { return [own] }
        return [own, own.deletingLastPathComponent().deletingLastPathComponent()]
    }

    private static func altStoreGroups(in bundle: URL) -> [String] {
        guard let info = NSDictionary(contentsOf: bundle.appendingPathComponent("Info.plist")) else { return [] }
        return info["ALTAppGroups"] as? [String] ?? []
    }

    /// App Groups in the embedded provisioning profile (a signed plist; the XML sits inside the CMS envelope).
    private static func provisionedGroups(in bundle: URL) -> [String] {
        guard let data = try? Data(contentsOf: bundle.appendingPathComponent("embedded.mobileprovision")),
              let start = data.range(of: Data("<?xml".utf8)),
              let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex),
              let plist = try? PropertyListSerialization.propertyList(from: data.subdata(in: start.lowerBound..<end.upperBound), format: nil) as? [String: Any],
              let entitlements = plist["Entitlements"] as? [String: Any]
        else { return [] }
        return entitlements["com.apple.security.application-groups"] as? [String] ?? []
    }

    private static func canWrite(_ directory: URL) -> Bool {
        let probe = directory.appendingPathComponent(".linkrouter-probe")
        do {
            try Data("ok".utf8).write(to: probe, options: .atomic)
            try FileManager.default.removeItem(at: probe)
            return true
        } catch {
            return false
        }
    }
}

/// Keychain fallback when no App Group works: apps signed with the same profile
/// can share a keychain group (TEAMID.com.linkrouter.shared) or the default group.
enum SharedKeychain {
    private static let service = "com.linkrouter.shared"
    private static let sharedSuffix = "com.linkrouter.shared"

    /// Explicit shared group if the signature allows it, then the default group (nil). Empty if the keychain is unusable.
    static let groups: [String?] = {
        let probe = Data("probe".utf8)
        guard set(account: "probe", data: probe, group: nil) == errSecSuccess else { return [] }
        var list: [String?] = []
        if let prefix = defaultAccessGroup()?.split(separator: ".").first.map(String.init) {
            let shared = "\(prefix).\(sharedSuffix)"
            if set(account: "probe", data: probe, group: shared) == errSecSuccess { list.append(shared) }
        }
        list.append(nil)
        return list
    }()

    static var isAvailable: Bool { !groups.isEmpty }

    /// The explicit shared group, if one could be used.
    static var sharedGroup: String? { groups.compactMap { $0 }.first }

    static func write(_ data: Data, account: String) {
        for group in groups { set(account: account, data: data, group: group) }
    }

    static func readAll(account: String) -> [Data] {
        groups.compactMap { get(account: account, group: $0) }
    }

    private static func defaultAccessGroup() -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: "probe",
            kSecReturnAttributes as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let attributes = result as? [String: Any] else { return nil }
        return attributes[kSecAttrAccessGroup as String] as? String
    }

    private static func baseQuery(account: String, group: String?) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let group { query[kSecAttrAccessGroup as String] = group }
        return query
    }

    @discardableResult
    private static func set(account: String, data: Data, group: String?) -> OSStatus {
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
        ]
        let query = baseQuery(account: account, group: group)
        var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(attributes) { $1 } as CFDictionary, nil)
        }
        return status
    }

    private static func get(account: String, group: String?) -> Data? {
        var query = baseQuery(account: account, group: group)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }
}

/// Which channel this process can use, for the app's diagnostics screen.
enum SharedStorage {
    static var channel: SharedChannel {
        if AppGroup.isAvailable { return .appGroup }
        if SharedKeychain.isAvailable { return .keychain }
        return .none
    }

    static var isConnected: Bool { channel != .none }

    static var detail: String {
        switch channel {
        case .appGroup: return AppGroup.identifier
        case .keychain: return SharedKeychain.sharedGroup ?? "Default keychain group"
        case .none: return "Tried \(AppGroup.candidates.joined(separator: ", "))"
        }
    }
}
