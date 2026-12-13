import Foundation
import Observation
import UIKit

struct CatalogueApp: Codable, Identifiable, Hashable {
    struct DeepLink: Codable, Hashable {
        var name: String
        var example: String
    }

    var id: String
    var name: String
    var category: String
    var description: String
    var scheme: String
    var extraSchemes: [String]
    var bundleIdentifier: String?
    var domains: [String]
    var symbol: String
    var color: String
    var iconURL: String?
    var deepLinks: [DeepLink]
    var compatibility: [String]
    var evidence: [Evidence]
    var defaultProfile: RoutingProfile
}

private struct CatalogueFile: Codable {
    var formatVersion: Int
    var apps: [CatalogueApp]
}

/// The built-in application catalogue (ships in the app, generated from shared/src/catalogue).
@MainActor @Observable
final class CatalogueStore {
    static let shared = CatalogueStore()

    private(set) var apps: [CatalogueApp] = []
    /// Schemes iOS says can be opened. Only works for schemes listed in LSApplicationQueriesSchemes.
    private(set) var installedSchemes: Set<String> = []

    private init() {
        if let url = Bundle.main.url(forResource: "catalogue", withExtension: "json"),
           let data = try? Data(contentsOf: url),
           let file = try? JSON.decoder.decode(CatalogueFile.self, from: data) {
            apps = file.apps.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        }
    }

    var categories: [String] {
        Array(Set(apps.map(\.category))).sorted()
    }

    func app(id: String) -> CatalogueApp? { apps.first { $0.id == id } }

    func app(forScheme scheme: String) -> CatalogueApp? {
        apps.first { $0.scheme == scheme || $0.extraSchemes.contains(scheme) }
    }

    /// Schemes declared in Info.plist, the only ones canOpenURL may check.
    static let queryableSchemes: Set<String> = {
        Set((Bundle.main.object(forInfoDictionaryKey: "LSApplicationQueriesSchemes") as? [String]) ?? [])
    }()

    /// Refreshes which catalogue apps are installed.
    func detectInstalledApps() {
        var found: Set<String> = []
        for scheme in Self.queryableSchemes {
            if let url = URL(string: "\(scheme)://"), UIApplication.shared.canOpenURL(url) { found.insert(scheme) }
        }
        installedSchemes = found
    }

    /// true/false when iOS can tell, nil when the scheme can't be checked.
    func isInstalled(scheme: String) -> Bool? {
        guard Self.queryableSchemes.contains(scheme) else { return nil }
        return installedSchemes.contains(scheme)
    }

    var installedApps: [CatalogueApp] {
        apps.filter { app in ([app.scheme] + app.extraSchemes).contains { installedSchemes.contains($0) } }
    }
}

enum SchemeTester {
    /// Tries to open `scheme://`. Works for any scheme (no declaration needed). The completion gets
    /// false when no installed app handles it.
    @MainActor
    static func test(scheme: String, completion: @escaping (Bool) -> Void) {
        let cleaned = scheme.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !cleaned.isEmpty, let url = URL(string: cleaned.contains(":") ? cleaned : "\(cleaned)://") else {
            completion(false)
            return
        }
        UIApplication.shared.open(url, options: [:]) { success in completion(success) }
    }

    @MainActor
    static func open(_ string: String, completion: @escaping (Bool) -> Void = { _ in }) {
        guard let url = URL(string: string) else {
            completion(false)
            return
        }
        UIApplication.shared.open(url, options: [:]) { success in completion(success) }
    }
}
