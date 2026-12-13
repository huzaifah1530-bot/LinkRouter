import Foundation

/// Reads and writes the shared configuration.
///
/// Channels (see AppGroup.swift): every working App Group container, plus the
/// shared keychain item as a fallback for installs whose signature has no usable
/// App Group. The app writes to every channel; readers take the copy with the
/// highest `version`, so a mismatch between what the app and the extension can
/// open still resolves.
///
/// Safe updates:
///   - Files are written atomically (temporary file + rename) under NSFileCoordinator,
///     so a reader never sees half a file.
///   - The previous good file is kept as `configuration.previous.json`.
///   - `version` goes up on every save. The extension compares it on each request
///     instead of relying on notifications (suspended extensions aren't woken by
///     file changes).
final class ConfigurationStore {
    static let shared = ConfigurationStore()

    private let fileName = "configuration.json"
    private let backupName = "configuration.previous.json"
    private let heartbeatName = "extension-status.json"
    private let keychainConfigAccount = "configuration"
    private let keychainHeartbeatAccount = "extension-status"

    /// App Group folders, or the app's own folder when there's no App Group.
    private var directories: [URL] {
        let groups = AppGroup.working.map(\.directory)
        return groups.isEmpty ? [AppGroup.localDirectory] : groups
    }

    // MARK: Reading

    /// Raw JSON of the newest readable configuration, or nil if none exists yet.
    func readData() -> Data? {
        var best: (version: Int, data: Data)?
        func consider(_ data: Data?) {
            guard let data, let version = Self.version(of: data) else { return }
            if best == nil || version > best!.version { best = (version, data) }
        }
        for directory in directories {
            consider(coordinatedRead(directory.appendingPathComponent(fileName)))
        }
        if best == nil {
            for directory in directories { consider(coordinatedRead(directory.appendingPathComponent(backupName))) }
        }
        for data in SharedKeychain.readAll(account: keychainConfigAccount) { consider(data) }
        return best?.data
    }

    func read() -> SharedConfiguration? {
        guard let data = readData() else { return nil }
        return try? JSON.decoder.decode(SharedConfiguration.self, from: data)
    }

    /// The configuration's version if the data looks like a valid configuration.
    private static func version(of data: Data) -> Int? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              object["formatVersion"] != nil, object["profiles"] is [Any] else { return nil }
        return (object["version"] as? NSNumber)?.intValue ?? 0
    }

    // MARK: Writing

    /// Saves `configuration` with a version higher than anything stored. Returns the saved copy.
    @discardableResult
    func write(_ configuration: SharedConfiguration) throws -> SharedConfiguration {
        var next = configuration
        let stored = readData().flatMap(Self.version(of:)) ?? 0
        next.version = max(configuration.version, stored) + 1
        next.updatedAt = ISO8601DateFormatter().string(from: Date())
        let data = try JSON.encoder.encode(next)

        var lastError: Error?
        var wroteFile = false
        for directory in directories {
            do {
                try coordinatedWrite(data, to: directory.appendingPathComponent(fileName), backup: directory.appendingPathComponent(backupName))
                wroteFile = true
            } catch {
                lastError = error
            }
        }
        SharedKeychain.write(data, account: keychainConfigAccount)
        if !wroteFile, let lastError { throw lastError }
        return next
    }

    private func coordinatedWrite(_ data: Data, to url: URL, backup: URL) throws {
        var coordinationError: NSError?
        var writeError: Error?
        NSFileCoordinator().coordinate(writingItemAt: url, options: .forReplacing, error: &coordinationError) { target in
            do {
                let fm = FileManager.default
                if fm.fileExists(atPath: target.path) {
                    if fm.fileExists(atPath: backup.path) { try? fm.removeItem(at: backup) }
                    try? fm.copyItem(at: target, to: backup)
                }
                try data.write(to: target, options: [.atomic])
            } catch {
                writeError = error
            }
        }
        if let coordinationError { throw coordinationError }
        if let writeError { throw writeError }
    }

    private func coordinatedRead(_ url: URL) -> Data? {
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        var result: Data?
        var error: NSError?
        NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &error) { readURL in
            result = try? Data(contentsOf: readURL)
        }
        return result
    }

    // MARK: Extension heartbeat

    func readHeartbeat() -> ExtensionHeartbeat? {
        var candidates: [Data] = directories.compactMap { coordinatedRead($0.appendingPathComponent(heartbeatName)) }
        candidates += SharedKeychain.readAll(account: keychainHeartbeatAccount)
        let beats = candidates.compactMap { try? JSON.decoder.decode(ExtensionHeartbeat.self, from: $0) }
        return beats.max { ($0.lastSeenDate ?? .distantPast) < ($1.lastSeenDate ?? .distantPast) }
    }

    func writeHeartbeat(_ heartbeat: ExtensionHeartbeat) {
        guard let data = try? JSON.encoder.encode(heartbeat) else { return }
        for directory in AppGroup.working.map(\.directory) {
            try? data.write(to: directory.appendingPathComponent(heartbeatName), options: [.atomic])
        }
        SharedKeychain.write(data, account: keychainHeartbeatAccount)
    }
}
