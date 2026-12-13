import Foundation
import Observation
import UIKit

/// Signed-in account state. The account is optional: routing works without it.
@MainActor @Observable
final class AccountStore {
    static let shared = AccountStore()

    private(set) var user: APIUser?
    var isWorking = false

    private let api = APIClient.shared
    private let userKey = "lr.account.user"

    private init() {
        if let data = UserDefaults.standard.data(forKey: userKey), api.hasSession {
            user = try? JSONDecoder().decode(APIUser.self, from: data)
        }
        api.onSignedOut = { [weak self] in
            self?.setUser(nil)
        }
    }

    var isSignedIn: Bool { user != nil && api.hasSession }

    private func setUser(_ user: APIUser?) {
        self.user = user
        if let user, let data = try? JSONEncoder().encode(user) {
            UserDefaults.standard.set(data, forKey: userKey)
        } else {
            UserDefaults.standard.removeObject(forKey: userKey)
        }
    }

    private var deviceName: String { UIDevice.current.name }

    func signIn(email: String, password: String) async throws {
        isWorking = true
        defer { isWorking = false }
        let response: SessionResponse = try await api.send("POST", "/auth/login", body: ["email": email, "password": password, "deviceName": deviceName])
        api.store(response)
        setUser(response.user)
    }

    func register(email: String, password: String, displayName: String) async throws {
        isWorking = true
        defer { isWorking = false }
        let response: SessionResponse = try await api.send(
            "POST", "/auth/register",
            body: ["email": email, "password": password, "displayName": displayName, "deviceName": deviceName]
        )
        api.store(response)
        setUser(response.user)
    }

    func refreshProfile() async {
        guard api.hasSession else { return }
        if let me: APIUser = try? await api.send("GET", "/users/me", auth: true) { setUser(me) }
    }

    func update(displayName: String? = nil, syncEnabled: Bool? = nil, preferences: [String: Any]? = nil) async throws {
        var body: [String: Any] = [:]
        if let displayName { body["displayName"] = displayName }
        if let syncEnabled { body["syncEnabled"] = syncEnabled }
        if let preferences { body["preferences"] = preferences }
        let me: APIUser = try await api.send("PATCH", "/users/me", body: body, auth: true)
        setUser(me)
    }

    func signOut() async {
        if let refresh = api.tokens?.refreshToken {
            _ = try? await api.raw("POST", "/auth/logout", body: ["refreshToken": refresh])
        }
        api.clearTokens()
        setUser(nil)
        SyncLedger().save()
    }

    func signOutEverywhere() async throws {
        _ = try await api.raw("POST", "/auth/logout-all", auth: true)
        api.clearTokens()
        setUser(nil)
        SyncLedger().save()
    }

    func changePassword(current: String, new: String) async throws {
        _ = try await api.raw("POST", "/auth/password/change", body: ["currentPassword": current, "newPassword": new], auth: true)
        // Changing the password signs out every session, including this one.
        api.clearTokens()
        setUser(nil)
    }

    func requestPasswordReset(email: String) async throws {
        _ = try await api.raw("POST", "/auth/password/forgot", body: ["email": email])
    }

    func resetPassword(token: String, newPassword: String) async throws {
        _ = try await api.raw("POST", "/auth/password/reset", body: ["token": token, "newPassword": newPassword])
    }

    /// Deletes the account and everything stored on the server. Local apps stay on this device.
    func deleteAccount(password: String) async throws {
        _ = try await api.raw("DELETE", "/users/me", body: ["password": password], auth: true)
        api.clearTokens()
        setUser(nil)
        SyncLedger().save()
    }
}
