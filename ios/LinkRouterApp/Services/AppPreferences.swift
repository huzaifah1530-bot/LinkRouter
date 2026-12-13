import SwiftUI

/// App-only preferences (not read by the extension).
enum AppPreferences {
    static let appearanceKey = "lr.appearance"
    static let autoSyncKey = "lr.sync.auto"
    static let defaultVisibilityKey = "lr.profiles.defaultVisibility"
    static let apiBaseURLKey = "lr.api.baseURL"
    static let onboardingKey = "lr.onboarding.done"

    enum Appearance: String, CaseIterable, Identifiable {
        case system, light, dark
        var id: String { rawValue }
        var label: String {
            switch self {
            case .system: return "Automatic"
            case .light: return "Light"
            case .dark: return "Dark"
            }
        }
        var colorScheme: ColorScheme? {
            switch self {
            case .system: return nil
            case .light: return .light
            case .dark: return .dark
            }
        }
    }

    /// Server address. Set in Settings › Account › Server, or at build time with LR_API_BASE_URL.
    static var apiBaseURL: URL? {
        let stored = UserDefaults.standard.string(forKey: apiBaseURLKey)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let fromBuild = (Bundle.main.object(forInfoDictionaryKey: "LRDefaultAPIBaseURL") as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let candidate = !stored.isEmpty ? stored : (fromBuild.contains("$(") ? "" : fromBuild)
        guard !candidate.isEmpty, let url = URL(string: candidate), let scheme = url.scheme, scheme == "https" || scheme == "http" else { return nil }
        return url
    }

    static var appVersion: String {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"
        return "\(version) (\(build))"
    }
}
