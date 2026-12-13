import Foundation
import Observation
import SwiftUI

/// Bookkeeping for cloud sync, kept per profile on this device.
struct SyncLedger: Codable {
    struct Entry: Codable {
        var serverVersion: Int?
        var dirty: Bool
        var deleted: Bool
    }

    var cursor: Int = 0
    var settingsVersion: Int?
    var settingsDirty: Bool = false
    var entries: [String: Entry] = [:]
    var lastSync: Date?

    static let key = "lr.sync.ledger"

    static func load() -> SyncLedger {
        guard let data = UserDefaults.standard.data(forKey: key), let ledger = try? JSONDecoder().decode(SyncLedger.self, from: data) else { return SyncLedger() }
        return ledger
    }

    func save() {
        if let data = try? JSONEncoder().encode(self) { UserDefaults.standard.set(data, forKey: Self.key) }
    }
}

/// The app's source of truth for routing configuration. Every change is
/// written to the App Group so the Safari extension picks it up.
@MainActor @Observable
final class AppModel {
    private(set) var configuration: SharedConfiguration
    private(set) var heartbeat: ExtensionHeartbeat?
    private(set) var lastSaveError: String?
    var ledger: SyncLedger

    private let store = ConfigurationStore.shared
    let engine = CoreEngine.shared
    @ObservationIgnored private var saveTask: Task<Void, Never>?
    /// Called after local changes so sync can push them.
    @ObservationIgnored var onLocalChange: (() -> Void)?

    init() {
        ledger = SyncLedger.load()
        if let existing = store.read() {
            configuration = existing
        } else {
            configuration = SharedConfiguration()
            saveNow()
        }
        heartbeat = store.readHeartbeat()
    }

    // MARK: Reading

    var profiles: [RoutingProfile] { configuration.profiles }
    var settings: GlobalSettings { configuration.settings }
    var activeProfileCount: Int { profiles.filter(\.enabled).count }

    func profile(id: String) -> RoutingProfile? { profiles.first { $0.id == id } }

    func binding(for id: String) -> Binding<RoutingProfile>? {
        guard let initial = profile(id: id) else { return nil }
        return Binding(
            get: { [weak self] in MainActor.assumeIsolated { self?.profile(id: id) ?? initial } },
            set: { [weak self] newValue in MainActor.assumeIsolated { self?.update(newValue) } }
        )
    }

    var isEnabled: Bool {
        get { configuration.enabled }
        set {
            configuration.enabled = newValue
            markSettingsChanged()
        }
    }

    func updateSettings(_ change: (inout GlobalSettings) -> Void) {
        change(&configuration.settings)
        markSettingsChanged()
    }

    // MARK: Profile changes

    func update(_ profile: RoutingProfile) {
        guard let index = configuration.profiles.firstIndex(where: { $0.id == profile.id }) else { return }
        guard configuration.profiles[index] != profile else { return }
        var changed = profile
        changed.metadata.updatedAt = ISO8601DateFormatter().string(from: Date())
        configuration.profiles[index] = changed
        markDirty(profile.id)
    }

    @discardableResult
    func add(_ profile: RoutingProfile) -> RoutingProfile {
        var copy = profile
        copy.id = uniqueID(base: profile.id)
        let now = ISO8601DateFormatter().string(from: Date())
        if copy.metadata.createdAt == nil { copy.metadata.createdAt = now }
        copy.metadata.updatedAt = now
        configuration.profiles.append(copy)
        markDirty(copy.id)
        return copy
    }

    func remove(id: String) {
        configuration.profiles.removeAll { $0.id == id }
        var entry = ledger.entries[id] ?? SyncLedger.Entry(serverVersion: nil, dirty: false, deleted: false)
        entry.deleted = true
        entry.dirty = entry.serverVersion != nil
        if entry.serverVersion == nil { ledger.entries[id] = nil } else { ledger.entries[id] = entry }
        ledger.save()
        scheduleSave()
    }

    func moveProfiles(from source: IndexSet, to destination: Int) {
        configuration.profiles.move(fromOffsets: source, toOffset: destination)
        scheduleSave()
    }

    func setEnabled(_ enabled: Bool, for id: String) {
        guard var profile = profile(id: id) else { return }
        profile.enabled = enabled
        update(profile)
    }

    func uniqueID(base: String) -> String {
        let cleaned = Self.slug(base)
        let taken = Set(profiles.map(\.id))
        if !taken.contains(cleaned) { return cleaned }
        var n = 2
        while taken.contains("\(cleaned)-\(n)") { n += 1 }
        return "\(cleaned)-\(n)"
    }

    static func slug(_ text: String) -> String {
        let lowered = text.lowercased()
        var out = ""
        for scalar in lowered.unicodeScalars {
            if CharacterSet.alphanumerics.contains(scalar), scalar.isASCII { out.unicodeScalars.append(scalar) } else if !out.hasSuffix("-") { out.append("-") }
        }
        let trimmed = out.trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        return trimmed.isEmpty ? "app-\(Int(Date().timeIntervalSince1970))" : String(trimmed.prefix(60))
    }

    /// Adds a catalogue app's default profile.
    @discardableResult
    func addFromCatalogue(_ app: CatalogueApp) -> RoutingProfile {
        var profile = app.defaultProfile
        profile.enabled = true
        profile.metadata.source = "catalogue"
        profile.metadata.catalogueId = app.id
        return add(profile)
    }

    /// Adds validated profiles from an import. Imported apps start turned off so nothing runs before you've looked.
    func addImported(_ reports: [ValidationReport], source: String, enable: Bool = false) -> [RoutingProfile] {
        var added: [RoutingProfile] = []
        for report in reports where report.ok {
            guard var profile = report.profile else { continue }
            profile.enabled = enable
            if source != "keep" { profile.metadata.source = source }
            added.append(add(profile))
        }
        return added
    }

    func exportAll() -> String {
        engine.exportBundle(profiles, settings: settings)
    }

    func validate(_ profile: RoutingProfile) -> ValidationReport {
        engine.validate(profile)
    }

    // MARK: Sync hooks

    private func markDirty(_ id: String) {
        var entry = ledger.entries[id] ?? SyncLedger.Entry(serverVersion: nil, dirty: true, deleted: false)
        entry.dirty = true
        entry.deleted = false
        ledger.entries[id] = entry
        ledger.save()
        scheduleSave()
    }

    private func markSettingsChanged() {
        ledger.settingsDirty = true
        ledger.save()
        scheduleSave()
    }

    /// Applies a profile that came from the server without marking it dirty.
    func applyRemote(_ profile: RoutingProfile, serverVersion: Int) {
        if let index = configuration.profiles.firstIndex(where: { $0.id == profile.id }) {
            configuration.profiles[index] = profile
        } else {
            configuration.profiles.append(profile)
        }
        ledger.entries[profile.id] = SyncLedger.Entry(serverVersion: serverVersion, dirty: false, deleted: false)
        scheduleSave(notify: false)
    }

    func applyRemoteDeletion(id: String) {
        configuration.profiles.removeAll { $0.id == id }
        ledger.entries[id] = nil
        scheduleSave(notify: false)
    }

    func applyRemoteSettings(_ settings: GlobalSettings, enabled: Bool?) {
        configuration.settings = settings
        if let enabled { configuration.enabled = enabled }
        scheduleSave(notify: false)
    }

    // MARK: Saving

    func scheduleSave(notify: Bool = true) {
        saveTask?.cancel()
        saveTask = Task { @MainActor [weak self] in
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled, let self else { return }
            self.saveNow()
            if notify { self.onLocalChange?() }
        }
    }

    func saveNow() {
        do {
            configuration = try store.write(configuration)
            lastSaveError = nil
        } catch {
            lastSaveError = error.localizedDescription
        }
        ledger.save()
    }

    func refreshExtensionStatus() {
        heartbeat = store.readHeartbeat()
    }

    /// The extension is "active" if it has run in the last 3 days.
    var extensionSeenRecently: Bool {
        guard let date = heartbeat?.lastSeenDate else { return false }
        return Date().timeIntervalSince(date) < 3 * 86_400
    }
}
