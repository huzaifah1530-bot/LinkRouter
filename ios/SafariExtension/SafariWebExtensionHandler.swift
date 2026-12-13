import Foundation
import SafariServices

/// Native half of the Safari extension. The background script sends messages here
/// with `browser.runtime.sendNativeMessage`. This process can read the App Group
/// configuration and runs the routing engine (and sandboxed converters) locally.
/// No URL ever leaves the device.
final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let message = item?.userInfo?[SFExtensionMessageKey]
        let reply = ExtensionMessageRouter.shared.handle(message)
        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: reply]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
}

/// Handles one message from the background script and returns a JSON-compatible reply.
final class ExtensionMessageRouter {
    static let shared = ExtensionMessageRouter()

    private let engine = CoreEngine.shared
    private let store = ConfigurationStore.shared
    private var lastHeartbeat = Date.distantPast
    private var lastSummary: [String: Any] = [:]
    private let lock = NSLock()

    func handle(_ message: Any?) -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        guard let message = message as? [String: Any], let type = message["type"] as? String else {
            return ["error": "Unknown message"]
        }
        let summary = loadConfiguration()
        writeHeartbeat(configVersion: summary["version"] as? Int ?? 0)

        switch type {
        case "state":
            var reply: [String: Any] = [
                "version": summary["version"] as? Int ?? 0,
                "enabled": summary["enabled"] as? Bool ?? false,
                "domains": summary["domains"] as? [String] ?? [],
            ]
            if let settings = summary["settings"] as? [String: Any] {
                reply["afterSwap"] = settings["afterSwap"] as? String ?? "auto"
                reply["respectDecline"] = settings["respectDecline"] as? Bool ?? true
            }
            if let error = summary["error"] as? String { reply["error"] = error }
            return reply

        case "route":
            var input: [String: Any] = ["url": message["url"] as? String ?? ""]
            if let from = message["fromUrl"] as? String { input["fromUrl"] = from }
            input["navigationType"] = message["navigationType"] as? String ?? "unknown"
            input["force"] = message["force"] as? Bool ?? false
            guard let inputJSON = JSON.string(fromObject: input),
                  let resultJSON = engine.route(inputJSON: inputJSON),
                  let result = JSON.object(from: resultJSON) as? [String: Any] else {
                return ["action": "none", "reason": "native-error", "detail": engine.loadError ?? "Engine unavailable"]
            }
            return result

        case "describe":
            guard let url = message["url"] as? String,
                  let resultJSON = engine.describe(url: url),
                  let result = JSON.object(from: resultJSON) as? [String: Any] else {
                return ["action": "none", "reason": "native-error"]
            }
            return result

        default:
            return ["error": "Unknown message type"]
        }
    }

    /// Reads the App Group file and loads it into the engine. The engine skips
    /// the work when the version hasn't changed.
    private func loadConfiguration() -> [String: Any] {
        guard SharedStorage.isConnected else {
            return ["version": 0, "enabled": false, "domains": [], "error": "The extension has no App Group or shared keychain (\(SharedStorage.detail))"] as [String: Any]
        }
        guard let data = store.readData() else {
            return ["version": 0, "enabled": false, "domains": [], "error": "Open LinkRouter once to set it up"]
        }
        let json = String(decoding: data, as: UTF8.self)
        guard let summaryJSON = engine.loadConfiguration(json: json),
              let summary = JSON.object(from: summaryJSON) as? [String: Any] else {
            return lastSummary.isEmpty ? ["version": 0, "enabled": false, "domains": [], "error": engine.loadError ?? "Engine unavailable"] : lastSummary
        }
        lastSummary = summary
        return summary
    }

    private func writeHeartbeat(configVersion: Int) {
        guard Date().timeIntervalSince(lastHeartbeat) > 60 else { return }
        lastHeartbeat = Date()
        store.writeHeartbeat(ExtensionHeartbeat(
            lastSeen: ISO8601DateFormatter().string(from: Date()),
            configVersion: configVersion,
            coreVersion: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0",
            appGroup: "\(SharedStorage.channel.label): \(SharedStorage.detail)"
        ))
    }
}
