import Foundation

struct CommunityListing: Decodable, Identifiable, Hashable {
    struct App: Decodable, Hashable { var scheme: String; var symbol: String?; var color: String?; var iconURL: String? }
    struct Author: Decodable, Hashable { var id: String; var displayName: String; var memberSince: String? }
    struct Rating: Decodable, Hashable { var average: Double?; var count: Int }

    var id: String
    var name: String
    var description: String
    var category: String?
    var app: App
    var domains: [String]
    var patterns: [String]
    var contentTypes: [String]
    var author: Author
    var version: Int
    var verified: Bool
    var downloads: Int
    var rating: Rating
    var publishedAt: String?
    var updatedAt: String
}

struct CommunityDetail: Decodable, Identifiable {
    struct ConverterInfo: Decodable, Hashable { var id: String; var name: String; var description: String; var contentTypes: [String] }
    struct Change: Decodable, Hashable { var version: Int; var changelog: String; var date: String }

    var id: String
    var name: String
    var description: String
    var category: String?
    var app: CommunityListing.App
    var domains: [String]
    var patterns: [String]
    var contentTypes: [String]
    var author: CommunityListing.Author
    var version: Int
    var verified: Bool
    var visibility: String?
    var downloads: Int
    var rating: CommunityListing.Rating
    var updatedAt: String
    var requiredSchemes: [String]
    var converters: [ConverterInfo]
    var usesJavaScript: Bool
    var compatibility: [String]
    var evidence: [Evidence]
    var changelog: [Change]
    var isOwner: Bool
    var profile: RoutingProfile
}

struct CommunityReview: Decodable, Identifiable, Hashable {
    var id: String
    var rating: Int
    var review: String
    var author: CommunityListing.Author
    var updatedAt: String
}

struct ListingPage: Decodable {
    var profiles: [CommunityListing]
    var nextOffset: Int?
}

/// A profile stored on the server for the signed-in user.
struct OwnServerProfile: Decodable, Identifiable, Hashable {
    var id: String
    var clientId: String
    var name: String
    var visibility: String
    var currentVersion: Int
}

enum CommunitySort: String, CaseIterable, Identifiable {
    case popular, recent, downloads, rating
    var id: String { rawValue }
    var label: String {
        switch self {
        case .popular: return "Popular"
        case .recent: return "Recently Updated"
        case .downloads: return "Most Downloaded"
        case .rating: return "Top Rated"
        }
    }
}

@MainActor
enum CommunityService {
    private static var api: APIClient { .shared }

    static func list(sort: CommunitySort, query: String, category: String?, verifiedOnly: Bool, offset: Int) async throws -> ListingPage {
        var params: [String: String] = ["sort": sort.rawValue, "limit": "25", "offset": String(offset)]
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if !q.isEmpty { params["q"] = q }
        if let category { params["category"] = category }
        if verifiedOnly { params["verified"] = "true" }
        return try await api.send("GET", "/community/search", query: params, auth: AccountStore.shared.isSignedIn)
    }

    static func detail(id: String) async throws -> CommunityDetail {
        try await api.send("GET", "/community/profiles/\(id)", auth: AccountStore.shared.isSignedIn)
    }

    static func reviews(id: String) async throws -> [CommunityReview] {
        struct Page: Decodable { var reviews: [CommunityReview] }
        let page: Page = try await api.send("GET", "/community/profiles/\(id)/reviews")
        return page.reviews
    }

    /// Records the download and returns a copy (turned off) for the local configuration.
    static func importProfile(id: String) async throws -> RoutingProfile {
        struct Imported: Decodable { var profile: RoutingProfile }
        let imported: Imported = try await api.send("POST", "/profiles/\(id)/import", auth: AccountStore.shared.isSignedIn)
        return imported.profile
    }

    static func review(id: String, rating: Int, text: String) async throws {
        _ = try await api.raw("POST", "/community/profiles/\(id)/reviews", body: ["rating": rating, "review": text] as [String: Any], auth: true)
    }

    static func report(id: String, reason: String, description: String) async throws {
        _ = try await api.raw("POST", "/community/profiles/\(id)/report", body: ["reason": reason, "description": description], auth: true)
    }

    /// Uploads (or updates) a local profile on the server and publishes it. Only called after the user confirms.
    static func publish(_ profile: RoutingProfile, visibility: String, changelog: String) async throws -> String {
        let own: [OwnServerProfile] = try await ownProfiles()
        let serverID: String
        if let existing = own.first(where: { $0.clientId == profile.id }) {
            let updated: OwnServerProfile = try await api.send(
                "PATCH", "/profiles/\(existing.id)",
                body: ["profile": JSON.foundation(profile), "changelog": changelog.isEmpty ? "Updated" : changelog] as [String: Any],
                auth: true
            )
            serverID = updated.id
        } else {
            let created: OwnServerProfile = try await api.send(
                "POST", "/profiles",
                body: ["profile": JSON.foundation(profile), "changelog": changelog.isEmpty ? "First version" : changelog] as [String: Any],
                auth: true
            )
            serverID = created.id
        }
        _ = try await api.raw("POST", "/community/profiles/\(serverID)/publish", body: ["consent": true, "visibility": visibility] as [String: Any], auth: true)
        return serverID
    }

    static func unpublish(serverID: String) async throws {
        _ = try await api.raw("DELETE", "/community/profiles/\(serverID)/publish", auth: true)
    }

    static func ownProfiles() async throws -> [OwnServerProfile] {
        struct List: Decodable { var profiles: [OwnServerProfile] }
        let list: List = try await api.send("GET", "/profiles", auth: true)
        return list.profiles
    }
}
