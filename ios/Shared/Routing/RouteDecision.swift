import Foundation

/// The engine's answer for one URL (mirrors RouteDecision in shared/src/engine/router.ts).
struct RouteDecision: Codable, Hashable {
    struct MatchRef: Codable, Hashable {
        var profileId: String
        var profileName: String
        var swapId: String
        var swapName: String
        var scheme: String
    }

    var action: String = "none"
    var destination: String?
    var url: String?
    var reason: String?
    var detail: String?
    var profileId: String?
    var profileName: String?
    var swapId: String?
    var swapName: String?
    var scheme: String?
    var match: MatchRef?
    var trace: [String]?
    var error: String?

    var isSwap: Bool { action == "swap" }

    var summary: String {
        if let error { return error }
        switch action {
        case "swap": return "Opens \(destination ?? "")"
        case "navigate": return "Opens \(url ?? "") in Safari"
        default:
            switch reason {
            case "disabled": return "LinkRouter is off"
            case "invalid-url": return "That isn't a valid web address"
            case "not-web": return "Only http and https links are routed"
            case "no-profile": return "No app handles this website"
            case "no-swap": return "No swap matches this page"
            case "trigger": return "Stays in Safari (you're still on the same swap)"
            case "conversion-failed": return detail ?? "The swap couldn't convert this link"
            default: return "Stays in Safari"
            }
        }
    }
}

struct ValidationIssue: Codable, Hashable, Identifiable {
    var path: String
    var message: String
    var id: String { path + "|" + message }
}

struct ValidationReport: Codable, Hashable {
    var ok: Bool
    var errors: [ValidationIssue]
    var warnings: [ValidationIssue]
    var notes: [String]?
    var migratedFrom: Int?
    var profile: RoutingProfile?
    var error: String?

    static func failure(_ message: String) -> ValidationReport {
        ValidationReport(ok: false, errors: [ValidationIssue(path: "(profile)", message: message)], warnings: [], notes: nil, migratedFrom: nil, profile: nil, error: message)
    }
}

struct ImportReport: Codable {
    var results: [ValidationReport]
    var error: String?
}

struct MatchPreview: Codable, Hashable {
    var matched: Bool?
    var captures: [String: String]?
    var captureNames: [String]?
    var error: String?

    var didMatch: Bool { matched == true }
}

struct CodeRunResult: Codable, Hashable {
    var ok: Bool
    var value: JSONValue?
    var error: String?
    var logs: [String]?
}
