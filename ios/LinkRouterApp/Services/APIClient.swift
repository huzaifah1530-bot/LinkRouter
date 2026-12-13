import Foundation

struct APIError: LocalizedError {
    var status: Int
    var code: String
    var message: String
    var details: JSONValue?

    var errorDescription: String? { message }

    static let notConfigured = APIError(status: 0, code: "not_configured", message: "Add your LinkRouter server in Settings › Account first.")
    static let signedOut = APIError(status: 401, code: "unauthorized", message: "Sign in to continue.")
}

struct AuthTokens: Codable {
    var accessToken: String
    var accessTokenExpiresAt: Date
    var refreshToken: String
}

struct APIUser: Codable, Hashable {
    var id: String
    var email: String
    var displayName: String
    var role: String
    var syncEnabled: Bool
    var createdAt: String
    var preferences: [String: JSONValue]?
}

struct SessionResponse: Decodable {
    var accessToken: String
    var accessTokenExpiresIn: Int
    var refreshToken: String
    var user: APIUser
}

/// REST client for the LinkRouter backend. Only used for account, sync,
/// community and AI features. Routing never calls the network.
@MainActor
final class APIClient {
    static let shared = APIClient()

    private let session: URLSession
    private let tokensAccount = "tokens"
    private(set) var tokens: AuthTokens?
    private var refreshTask: Task<Void, Error>?
    /// Called when the server rejects the refresh token (signed out elsewhere, password changed).
    var onSignedOut: (() -> Void)?

    private init() {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 30
        config.httpCookieStorage = nil
        config.urlCache = nil
        session = URLSession(configuration: config)
        if let data = Keychain.get(tokensAccount) { tokens = try? JSONDecoder().decode(AuthTokens.self, from: data) }
    }

    var isConfigured: Bool { AppPreferences.apiBaseURL != nil }
    var hasSession: Bool { tokens != nil }

    func store(_ response: SessionResponse) {
        let next = AuthTokens(
            accessToken: response.accessToken,
            accessTokenExpiresAt: Date().addingTimeInterval(TimeInterval(response.accessTokenExpiresIn - 30)),
            refreshToken: response.refreshToken
        )
        tokens = next
        if let data = try? JSONEncoder().encode(next) { Keychain.set(data, for: tokensAccount) }
    }

    func clearTokens() {
        tokens = nil
        Keychain.delete(tokensAccount)
    }

    // MARK: Requests

    /// Sends a request and decodes the JSON reply. `body` is any JSON-compatible value.
    func send<T: Decodable>(_ method: String, _ path: String, body: Any? = nil, query: [String: String] = [:], auth: Bool = false, as type: T.Type = T.self) async throws -> T {
        let data = try await raw(method, path, body: body, query: query, auth: auth)
        if T.self == EmptyResponse.self, let empty = EmptyResponse() as? T { return empty }
        do {
            return try JSON.decoder.decode(T.self, from: data)
        } catch {
            throw APIError(status: 0, code: "decode", message: "The server sent something unexpected.")
        }
    }

    func raw(_ method: String, _ path: String, body: Any? = nil, query: [String: String] = [:], auth: Bool = false, retrying: Bool = false) async throws -> Data {
        guard let base = AppPreferences.apiBaseURL else { throw APIError.notConfigured }
        var components = URLComponents(url: base.appendingPathComponent("api/v1" + path), resolvingAgainstBaseURL: false)
        if !query.isEmpty { components?.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        guard let url = components?.url else { throw APIError(status: 0, code: "bad_url", message: "The server address isn't valid.") }

        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body, options: [])
        }
        if auth {
            let token = try await validAccessToken()
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        let data: Data
        let response: URLResponse
        do {
            let result = try await session.data(for: request)
            data = result.0
            response = result.1
        } catch {
            throw APIError(status: 0, code: "network", message: "Couldn't reach the server. Check your connection.")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401, auth, !retrying, tokens != nil {
            try await refreshTokens(force: true)
            return try await raw(method, path, body: body, query: query, auth: auth, retrying: true)
        }
        guard (200..<300).contains(status) else { throw Self.error(from: data, status: status) }
        return data
    }

    private static func error(from data: Data, status: Int) -> APIError {
        struct Envelope: Decodable {
            struct Inner: Decodable { var code: String; var message: String; var details: JSONValue? }
            var error: Inner
        }
        if let envelope = try? JSON.decoder.decode(Envelope.self, from: data) {
            return APIError(status: status, code: envelope.error.code, message: envelope.error.message, details: envelope.error.details)
        }
        return APIError(status: status, code: "http_\(status)", message: "The server returned an error (\(status)).")
    }

    // MARK: Tokens

    private func validAccessToken() async throws -> String {
        guard let tokens else { throw APIError.signedOut }
        if tokens.accessTokenExpiresAt > Date() { return tokens.accessToken }
        try await refreshTokens(force: false)
        guard let refreshed = self.tokens else { throw APIError.signedOut }
        return refreshed.accessToken
    }

    private func refreshTokens(force: Bool) async throws {
        if let refreshTask {
            try await refreshTask.value
            return
        }
        guard let current = tokens else { throw APIError.signedOut }
        if !force, current.accessTokenExpiresAt > Date() { return }
        let task = Task { @MainActor in
            do {
                let response: SessionResponse = try await self.send("POST", "/auth/refresh", body: ["refreshToken": current.refreshToken])
                self.store(response)
            } catch let error as APIError where error.status == 401 {
                self.clearTokens()
                self.onSignedOut?()
                throw APIError.signedOut
            }
        }
        refreshTask = task
        defer { refreshTask = nil }
        try await task.value
    }
}

struct EmptyResponse: Decodable {
    init() {}
}

extension JSON {
    /// Encodable value → Foundation JSON object, for request bodies.
    static func foundation<T: Encodable>(_ value: T) -> Any {
        guard let data = try? encoder.encode(value), let object = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) else { return NSNull() }
        return object
    }
}
