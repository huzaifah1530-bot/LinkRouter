import Foundation

/// Reads and writes the shared configuration in the App Group.
///
/// Safe updates:
///   - Writes go to a temporary file and are atomically renamed into place, so a
///     reader never sees half a file.
///   - The previous good file is kept as `configuration.previous.json`; if the
///     current file can't be parsed the reader uses it instead.
///   - Access is wrapped in NSFileCoordinator because the app and the
///     extension are different processes.
///   - `version` goes up on every save. The extension compares it on each
///     request instead of relying on notifications (suspended extensions
///     aren't woken by file changes).
final class ConfigurationStore {
    static let shared = ConfigurationStore()

    private let fileName = "configuration.json"
    private let backupName = "configuration.previous.json"
    private let heartbeatName = "extension-status.json"

    var fileURL: URL { AppGroup.directory.appendingPathComponent(fileName) }
    private var backupURL: URL { AppGroup.directory.appendingPathComponent(backupName) }
    private var heartbeatURL: URL { AppGroup.directory.appendingPathComponent(heartbeatName) }

    // MARK: Reading

    /// Raw JSON of the newest readable configuration, or nil if none exists yet.
    func readData() -> Data? {
        for url in [fileURL, backupURL] {
            if let data = coordinatedRead(url), Self.looksValid(data) { return data }
        }
        return nil
    }

    func read() -> SharedConfiguration? {
        guard let data = readData() else { return nil }
        return try? JSON.decoder.decode(SharedConfiguration.self, from: data)
    }

    private static func looksValid(_ data: Data) -> Bool {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
        return object["formatVersion"] != nil && object["profiles"] is [Any]
    }

    // MARK: Writing

    /// Saves `configuration` with a version higher than anything on disk. Returns the saved copy.
    @discardableResult
    func write(_ configuration: SharedConfiguration) throws -> SharedConfiguration {
        var next = configuration
        let onDisk = read()?.version ?? 0
        next.version = max(configuration.version, onDisk) + 1
        next.updatedAt = ISO8601DateFormatter().string(from: Date())
        let data = try JSON.encoder.encode(next)

        var coordinationError: NSError?
        var writeError: Error?
        NSFileCoordinator().coordinate(writingItemAt: fileURL, options: .forReplacing, error: &coordinationError) { url in
            do {
                let fm = FileManager.default
                if fm.fileExists(atPath: url.path) {
                    if fm.fileExists(atPath: self.backupURL.path) { try? fm.removeItem(at: self.backupURL) }
                    try? fm.copyItem(at: url, to: self.backupURL)
                }
                try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            } catch {
                writeError = error
            }
        }
        if let coordinationError { throw coordinationError }
        if let writeError { throw writeError }
        return next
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
        guard let data = coordinatedRead(heartbeatURL) else { return nil }
        return try? JSON.decoder.decode(ExtensionHeartbeat.self, from: data)
    }

    func writeHeartbeat(_ heartbeat: ExtensionHeartbeat) {
        guard let data = try? JSON.encoder.encode(heartbeat) else { return }
        try? data.write(to: heartbeatURL, options: [.atomic])
    }
}
