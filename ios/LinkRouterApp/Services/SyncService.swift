import Foundation
import Observation

/// Synchronises profiles and global settings with the backend.
///
/// Push: every profile changed on this device since the last sync is sent with
/// the server version it was based on. Pull: everything that changed on the
/// server after our cursor. Conflicts: the copy edited most recently wins; the
/// server keeps every version, so the other edit isn't lost.
@MainActor @Observable
final class SyncService {
    static let shared = SyncService()

    private(set) var isSyncing = false
    private(set) var lastError: String?

    private let api = APIClient.shared
    @ObservationIgnored private var pending = false

    private init() {}

    var autoSync: Bool {
        get { UserDefaults.standard.object(forKey: AppPreferences.autoSyncKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: AppPreferences.autoSyncKey) }
    }

    private struct PullResponse: Decodable {
        struct Item: Decodable {
            var clientId: String
            var version: Int
            var deleted: Bool
            var profile: RoutingProfile?
        }
        struct Settings: Decodable {
            var version: Int
            var settings: [String: JSONValue]
        }
        var cursor: Int
        var hasMore: Bool
        var profiles: [Item]
        var settings: Settings?
    }

    private struct PushResponse: Decodable {
        struct Applied: Decodable { var clientId: String; var version: Int; var deleted: Bool }
        struct Conflict: Decodable { var clientId: String; var version: Int; var deleted: Bool; var profile: RoutingProfile? }
        struct SettingsResult: Decodable { var version: Int; var conflict: Bool }
        var applied: [Applied]
        var conflicts: [Conflict]
        var settings: SettingsResult?
        var cursor: Int
    }

    /// The parts of the configuration that sync as "settings".
    private struct SyncedSettings: Codable {
        var enabled: Bool
        var settings: GlobalSettings
    }

    func syncIfAllowed(model: AppModel) {
        guard autoSync, AccountStore.shared.isSignedIn, AccountStore.shared.user?.syncEnabled != false else { return }
        Task { await sync(model: model, visible: false) }
    }

    func sync(model: AppModel, visible: Bool) async {
        guard AccountStore.shared.isSignedIn else { return }
        if isSyncing {
            pending = true
            return
        }
        isSyncing = true
        let pill = visible ? StatusPillCenter.shared.begin("Syncing…") : nil
        defer { isSyncing = false }
        do {
            try await push(model: model)
            try await pull(model: model)
            model.ledger.lastSync = Date()
            model.ledger.save()
            lastError = nil
            if let pill { StatusPillCenter.shared.finish(pill, success: true, text: "Synced") }
        } catch {
            lastError = error.localizedDescription
            if let pill { StatusPillCenter.shared.finish(pill, success: false, text: error.localizedDescription) }
        }
        if pending {
            pending = false
            Task { await sync(model: model, visible: false) }
        }
    }

    private func push(model: AppModel) async throws {
        var changes: [[String: Any]] = []
        for (id, entry) in model.ledger.entries where entry.dirty {
            let baseVersion: Any = entry.serverVersion.map { $0 as Any } ?? NSNull()
            var change: [String: Any] = ["clientId": id, "baseVersion": baseVersion]
            if entry.deleted {
                change["deleted"] = true
            } else if let profile = model.profile(id: id) {
                change["profile"] = JSON.foundation(profile)
            } else {
                continue
            }
            changes.append(change)
        }
        var body: [String: Any] = ["changes": Array(changes.prefix(200))]
        if model.ledger.settingsDirty {
            let synced = SyncedSettings(enabled: model.configuration.enabled, settings: model.settings)
            let baseVersion: Any = model.ledger.settingsVersion.map { $0 as Any } ?? NSNull()
            body["settings"] = ["baseVersion": baseVersion, "settings": JSON.foundation(synced)] as [String: Any]
        }
        guard !changes.isEmpty || body["settings"] != nil else { return }

        let response: PushResponse = try await api.send("POST", "/sync", body: body, auth: true)
        for applied in response.applied {
            if applied.deleted {
                model.ledger.entries[applied.clientId] = nil
            } else {
                model.ledger.entries[applied.clientId] = SyncLedger.Entry(serverVersion: applied.version, dirty: false, deleted: false)
            }
        }
        for conflict in response.conflicts {
            resolve(conflict: conflict, model: model)
        }
        if let settings = response.settings {
            model.ledger.settingsVersion = settings.version
            if !settings.conflict { model.ledger.settingsDirty = false }
            else { model.ledger.settingsVersion = nil }
        }
        model.ledger.save()
    }

    /// Newest edit wins. If ours is newer we keep it and push again on the next sync, based on the server's version.
    private func resolve(conflict: PushResponse.Conflict, model: AppModel) {
        let local = model.profile(id: conflict.clientId)
        let localDate = local?.metadata.updatedAt.flatMap { ISO8601DateFormatter().date(from: $0) } ?? .distantPast
        let remoteDate = conflict.profile?.metadata.updatedAt.flatMap { ISO8601DateFormatter().date(from: $0) } ?? .distantPast
        if conflict.deleted {
            if local != nil {
                // Deleted elsewhere but still here: keep ours and re-create it on the server.
                model.ledger.entries[conflict.clientId] = SyncLedger.Entry(serverVersion: conflict.version, dirty: true, deleted: false)
            } else {
                model.ledger.entries[conflict.clientId] = nil
            }
            return
        }
        if let remote = conflict.profile, remoteDate > localDate || local == nil {
            model.applyRemote(remote, serverVersion: conflict.version)
        } else {
            model.ledger.entries[conflict.clientId] = SyncLedger.Entry(serverVersion: conflict.version, dirty: true, deleted: false)
            pending = true
        }
    }

    private func pull(model: AppModel) async throws {
        var more = true
        var guardCount = 0
        while more && guardCount < 20 {
            guardCount += 1
            let response: PullResponse = try await api.send("GET", "/sync", query: ["cursor": String(model.ledger.cursor)], auth: true)
            for item in response.profiles {
                let entry = model.ledger.entries[item.clientId]
                if entry?.dirty == true { continue } // local edits win until they're pushed
                if item.deleted {
                    model.applyRemoteDeletion(id: item.clientId)
                } else if let profile = item.profile, entry?.serverVersion != item.version {
                    model.applyRemote(profile, serverVersion: item.version)
                }
            }
            if let settings = response.settings, !model.ledger.settingsDirty {
                if let data = try? JSON.encoder.encode(settings.settings),
                   let synced = try? JSON.decoder.decode(SyncedSettings.self, from: data) {
                    model.applyRemoteSettings(synced.settings, enabled: synced.enabled)
                }
                model.ledger.settingsVersion = settings.version
            }
            model.ledger.cursor = response.cursor
            more = response.hasMore
        }
        model.ledger.save()
    }

    /// After signing in: mark every local profile for upload so nothing is lost.
    func prepareFirstSync(model: AppModel) {
        model.ledger = SyncLedger()
        for profile in model.profiles {
            model.ledger.entries[profile.id] = SyncLedger.Entry(serverVersion: nil, dirty: true, deleted: false)
        }
        model.ledger.settingsDirty = false
        model.ledger.save()
    }
}
