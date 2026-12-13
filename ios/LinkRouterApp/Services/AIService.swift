import Foundation

struct AIGeneration: Decodable {
    struct Test: Decodable, Hashable {
        var input: String
        var expected: String?
        var actual: String?
        var matches: Bool
        var note: String?
    }

    var generationId: String
    var valid: Bool
    var profile: JSONValue
    var errors: [ValidationIssue]
    var warnings: [String]
    var explanation: String
    var limitations: [String]
    var missingInformation: [String]
    var evidence: [Evidence]
    var tests: [Test]
    var schemeConfirmed: Bool
}

struct AIExplanation: Decodable {
    struct SwapSummary: Decodable, Hashable {
        struct Example: Decodable, Hashable { var input: String?; var output: String? }
        var swapId: String?
        var summary: String?
        var example: Example?
    }
    var explanation: String
    var swaps: [SwapSummary]
    var concerns: [String]
}

struct AIHistoryItem: Decodable, Identifiable, Hashable {
    var id: String
    var kind: String
    var description: String?
    var status: String
    var createdAt: String
}

struct AIStatus: Decodable {
    var enabled: Bool
    var provider: String
    var perHour: Int
}

@MainActor
enum AIService {
    private static var api: APIClient { .shared }

    static func status() async -> AIStatus? {
        try? await api.send("GET", "/ai/status")
    }

    static func generate(description: String) async throws -> AIGeneration {
        try await api.send("POST", "/ai/generate-profile", body: ["description": description], auth: true)
    }

    static func modify(profile: RoutingProfile, instruction: String) async throws -> AIGeneration {
        try await api.send("POST", "/ai/modify-profile", body: ["profile": JSON.foundation(profile), "instruction": instruction] as [String: Any], auth: true)
    }

    static func explain(profile: RoutingProfile) async throws -> AIExplanation {
        try await api.send("POST", "/ai/explain-profile", body: ["profile": JSON.foundation(profile)], auth: true)
    }

    static func history() async throws -> [AIHistoryItem] {
        struct List: Decodable { var generations: [AIHistoryItem] }
        let list: List = try await api.send("GET", "/ai/generations", auth: true)
        return list.generations
    }

    static func clearHistory() async throws {
        _ = try await api.raw("DELETE", "/ai/generations", auth: true)
    }
}
