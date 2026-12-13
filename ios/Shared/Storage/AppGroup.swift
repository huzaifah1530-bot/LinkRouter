import Foundation

/// Finds the App Group shared by the app and the Safari extension.
///
/// Sideloading tools re-sign the app and often rename the App Group. The
/// identifier is therefore looked up at runtime instead of being hard-coded:
///   1. `ALTAppGroups` (written by AltStore / SideStore when they rewrite groups)
///   2. `LRAppGroupIdentifier` from Info.plist (set at build time)
///   3. the default `group.com.linkrouter.app`
/// The extension also checks its containing app's Info.plist, because some
/// tools only update the main app.
enum AppGroup {
    static let defaultIdentifier = "group.com.linkrouter.app"

    static let identifier: String = {
        for bundle in candidateBundles {
            if let groups = bundle.object(forInfoDictionaryKey: "ALTAppGroups") as? [String], let first = groups.first(where: { !$0.isEmpty }) {
                return first
            }
        }
        for bundle in candidateBundles {
            if let value = bundle.object(forInfoDictionaryKey: "LRAppGroupIdentifier") as? String,
               !value.isEmpty, !value.contains("$(") {
                return value
            }
        }
        return defaultIdentifier
    }()

    /// The current bundle, plus the containing app when running inside an extension.
    private static var candidateBundles: [Bundle] {
        var bundles = [Bundle.main]
        let url = Bundle.main.bundleURL
        if url.pathExtension == "appex" {
            let appURL = url.deletingLastPathComponent().deletingLastPathComponent()
            if let app = Bundle(url: appURL) { bundles.append(app) }
        }
        return bundles
    }

    /// nil when the App Group entitlement is missing (for example after a re-sign that dropped it).
    static var containerURL: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: identifier)
    }

    static var isAvailable: Bool { containerURL != nil }

    /// Directory used for shared files. Falls back to the app's own Application Support
    /// so the app still works on its own; the extension can't see that copy.
    static var directory: URL {
        if let container = containerURL {
            let dir = container.appendingPathComponent("LinkRouter", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            return dir
        }
        let fallback = (try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
            ?? FileManager.default.temporaryDirectory
        let dir = fallback.appendingPathComponent("LinkRouter", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }
}
