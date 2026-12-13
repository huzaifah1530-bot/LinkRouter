import Foundation
import JavaScriptCore

/// Runs profile JavaScript (converters and shouldSwap) in isolation.
///
/// Every call gets a brand-new JSContext in its own context group:
///   - A bare JavaScriptCore context has no network, file system, timers,
///     storage or DOM. Only standard JavaScript plus the URL helpers from
///     linkrouter-sandbox.js are available.
///   - Nothing carries over between calls.
///   - An execution time limit stops runaway code. The limit uses
///     JSContextGroupSetExecutionTimeLimit, which JavaScriptCore exports but
///     doesn't declare publicly, so it's looked up at runtime. If it's ever
///     missing, code still runs but without the watchdog.
///   - Code size is capped before anything runs.
/// The engine validates whatever comes back (scheme allow-list etc.).
enum ConverterSandbox {
    static let maxCodeLength = 64_000

    private typealias SetTimeLimit = @convention(c) (JSContextGroupRef?, Double, UnsafeRawPointer?, UnsafeMutableRawPointer?) -> Void

    private static let setTimeLimit: SetTimeLimit? = {
        // RTLD_DEFAULT on Darwin is (void *)-2.
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "JSContextGroupSetExecutionTimeLimit") else { return nil }
        return unsafeBitCast(symbol, to: SetTimeLimit.self)
    }()

    static var hasWatchdog: Bool { setTimeLimit != nil }

    private static let prelude: String = {
        guard let url = Bundle.main.url(forResource: "linkrouter-sandbox", withExtension: "js"),
              let source = try? String(contentsOf: url, encoding: .utf8) else { return "" }
        return source
    }()

    private static func isIdentifier(_ name: String) -> Bool {
        guard let first = name.unicodeScalars.first, CharacterSet.letters.union(CharacterSet(charactersIn: "_$")).contains(first) else { return false }
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "_$"))
        return name.unicodeScalars.allSatisfy { allowed.contains($0) } && name.count <= 100
    }

    private static func failure(_ message: String, logs: [String] = []) -> String {
        JSON.string(fromObject: ["ok": false, "error": message, "logs": logs] as [String: Any]) ?? #"{"ok":false,"error":"Sandbox error"}"#
    }

    /// Returns a JSON string: {"ok":true,"value":...,"logs":[...]} or {"ok":false,"error":"..."}.
    static func run(code: String, entry: String, argsJSON: String, timeoutMs: Double) -> String {
        guard !prelude.isEmpty else { return failure("Sandbox files are missing from the app") }
        guard code.count <= maxCodeLength else { return failure("The code is too long") }
        guard isIdentifier(entry) else { return failure("Invalid function name") }

        let group = JSContextGroupCreate()
        let seconds = max(0.01, min(timeoutMs, 2000) / 1000)
        setTimeLimit?(group, seconds, nil, nil)
        guard let globalRef = JSGlobalContextCreateInGroup(group, nil) else {
            JSContextGroupRelease(group)
            return failure("Couldn't start the sandbox")
        }
        let context: JSContext = JSContext(jsGlobalContextRef: globalRef)
        JSGlobalContextRelease(globalRef)
        JSContextGroupRelease(group)

        var thrown: String?
        context.exceptionHandler = { _, exception in
            thrown = exception?.toString() ?? "Unknown error"
        }

        context.evaluateScript(prelude)
        if let thrown { return failure("Sandbox setup failed: \(thrown)") }

        context.evaluateScript(code)
        if let message = thrown {
            return failure(message.contains("terminated") ? "Took too long and was stopped" : message)
        }

        let function = context.evaluateScript("typeof \(entry) === 'function' ? \(entry) : undefined")
        guard let invoke = context.objectForKeyedSubscript("__lr_invoke"), let function else {
            return failure("The function wasn't found")
        }
        let result = invoke.call(withArguments: [function, argsJSON])
        if let message = thrown {
            return failure(message.contains("terminated") ? "Took too long and was stopped" : message)
        }
        guard let result, result.isString, let text = result.toString() else { return failure("No result") }
        return text
    }
}
