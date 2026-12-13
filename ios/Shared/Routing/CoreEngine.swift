import Foundation
import JavaScriptCore

/// Swift front end for the shared routing engine (linkrouter-core.js).
///
/// The same JavaScript that the backend uses for validation runs here, so the
/// app, the extension and the server always agree on what a profile means.
/// Profile code never runs in this context: the engine calls `__lr_runCode`,
/// which hands it to `ConverterSandbox`.
final class CoreEngine {
    static let shared = CoreEngine()

    private let lock = NSLock()
    private var context: JSContext?
    private(set) var loadError: String?

    private init() {}

    private func makeContext() -> JSContext? {
        guard let url = Bundle.main.url(forResource: "linkrouter-core", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8) else {
            loadError = "linkrouter-core.js is missing from the app bundle"
            return nil
        }
        guard let context = JSContext() else {
            loadError = "JavaScriptCore is unavailable"
            return nil
        }
        context.name = "LinkRouter Core"
        context.exceptionHandler = { [weak self] _, exception in
            self?.loadError = exception?.toString()
        }
        let runCode: @convention(block) (String, String, String, String, Double) -> String = { _, code, entry, argsJSON, timeout in
            ConverterSandbox.run(code: code, entry: entry, argsJSON: argsJSON, timeoutMs: timeout)
        }
        context.setObject(unsafeBitCast(runCode, to: AnyObject.self), forKeyedSubscript: "__lr_runCode" as NSString)
        context.evaluateScript(source)
        guard let core = context.objectForKeyedSubscript("LinkRouterCore"), !core.isUndefined else {
            loadError = loadError ?? "The routing engine didn't start"
            return nil
        }
        loadError = nil
        return context
    }

    /// Calls `LinkRouterCore.<name>(...args)` and returns its string result.
    private func call(_ name: String, _ arguments: [Any]) -> String? {
        lock.lock()
        defer { lock.unlock() }
        if context == nil { context = makeContext() }
        guard let core = context?.objectForKeyedSubscript("LinkRouterCore"),
              let function = core.objectForKeyedSubscript(name), !function.isUndefined else { return nil }
        let result = function.call(withArguments: arguments)
        guard let result, result.isString else { return nil }
        return result.toString()
    }

    private func decode<T: Decodable>(_ type: T.Type, _ json: String?) -> T? {
        guard let json else { return nil }
        return JSON.decode(type, from: json)
    }

    // MARK: Configuration and routing (extension)

    /// Loads the App Group configuration. Returns the engine's summary as JSON.
    func loadConfiguration(json: String) -> String? {
        call("loadConfiguration", [json])
    }

    func loadedVersion() -> Int {
        lock.lock()
        defer { lock.unlock() }
        guard let value = context?.objectForKeyedSubscript("LinkRouterCore")?.objectForKeyedSubscript("loadedVersion")?.call(withArguments: []) else { return -1 }
        return Int(value.toInt32())
    }

    func route(inputJSON: String) -> String? {
        call("route", [inputJSON])
    }

    func describe(url: String) -> String? {
        call("describe", [url])
    }

    // MARK: App helpers

    func validate(_ profile: RoutingProfile) -> ValidationReport {
        decode(ValidationReport.self, call("validateProfile", [JSON.string(profile)])) ?? .failure(loadError ?? "The routing engine isn't available")
    }

    func validate(json: String) -> ValidationReport {
        decode(ValidationReport.self, call("validateProfile", [json])) ?? .failure(loadError ?? "The routing engine isn't available")
    }

    func parseImport(_ text: String) -> ImportReport {
        decode(ImportReport.self, call("parseImport", [text])) ?? ImportReport(results: [], error: loadError ?? "Couldn't read that")
    }

    func exportBundle(_ profiles: [RoutingProfile], settings: GlobalSettings?) -> String {
        var settingsJSON: Any = NSNull()
        if let settings { settingsJSON = JSON.string(settings) }
        return call("exportBundle", [JSON.string(profiles), settingsJSON]) ?? "{}"
    }

    func test(profile: RoutingProfile, url: String, fromURL: String?, force: Bool) -> RouteDecision {
        var from: Any = NSNull()
        if let fromURL, !fromURL.isEmpty { from = fromURL }
        return decode(RouteDecision.self, call("testProfile", [JSON.string(profile), url, from, force]))
            ?? RouteDecision(action: "none", error: loadError ?? "The routing engine isn't available")
    }

    func route(configuration: SharedConfiguration, url: String, fromURL: String?, force: Bool) -> RouteDecision {
        var input: [String: Any] = ["url": url, "force": force, "navigationType": "link"]
        if let fromURL, !fromURL.isEmpty { input["fromUrl"] = fromURL }
        let inputJSON = JSON.string(fromObject: input) ?? "{}"
        return decode(RouteDecision.self, call("routeWith", [JSON.string(configuration), inputJSON]))
            ?? RouteDecision(action: "none", error: loadError ?? "The routing engine isn't available")
    }

    func previewMatch(_ match: SwapMatch, conditions: [SwapCondition], url: String) -> MatchPreview? {
        decode(MatchPreview.self, call("previewMatch", [JSON.string(match), JSON.string(conditions), url]))
    }

    func previewTemplate(_ template: String, url: String, captures: [String: String]) -> String? {
        struct Out: Decodable { var output: String?; var error: String? }
        let out = decode(Out.self, call("previewTemplate", [template, url, JSON.string(captures)]))
        return out?.output ?? out?.error.map { "⚠︎ \($0)" }
    }

    func externalPrompt(description: String) -> String {
        call("externalPrompt", [description]) ?? ""
    }

    /// Runs a converter directly (for the converter editor's Test button).
    func runConverter(code: String, url: String, captures: [String: String]) -> CodeRunResult {
        let entry = Self.entryPoint(in: code, preferred: "convert") ?? "convert"
        let args: [Any] = [url, ["captures": captures, "swapId": "test", "swapName": "Test", "profileId": "test", "from": NSNull()] as [String: Any]]
        let argsJSON = JSON.string(fromObject: args) ?? "[]"
        let raw = ConverterSandbox.run(code: code, entry: entry, argsJSON: argsJSON, timeoutMs: 200)
        return JSON.decode(CodeRunResult.self, from: raw) ?? CodeRunResult(ok: false, value: nil, error: "No result", logs: nil)
    }

    /// Same rule as findEntryPoint in shared/src/engine/runner.ts.
    static func entryPoint(in code: String, preferred: String) -> String? {
        if code.range(of: "function\\s*\\*?\\s*\(preferred)\\s*\\(", options: .regularExpression) != nil { return preferred }
        if code.range(of: "(const|let|var)\\s+\(preferred)\\s*=", options: .regularExpression) != nil { return preferred }
        let patterns = ["function\\s+([A-Za-z_$][A-Za-z0-9_$]*)\\s*\\(", "(?:const|let|var)\\s+([A-Za-z_$][A-Za-z0-9_$]*)\\s*=\\s*(?:async\\s*)?(?:function|\\()"]
        for pattern in patterns {
            if let regex = try? NSRegularExpression(pattern: pattern),
               let match = regex.firstMatch(in: code, range: NSRange(code.startIndex..., in: code)),
               let range = Range(match.range(at: 1), in: code) {
                return String(code[range])
            }
        }
        return nil
    }
}
