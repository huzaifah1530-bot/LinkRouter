/**
 * Prelude for the converter sandbox (ios/Shared/Resources/linkrouter-sandbox.js).
 *
 * Swift creates a brand-new JSContext (in its own context group with an
 * execution time limit) for every converter call, evaluates this prelude,
 * then the profile's code, then calls `__lr_invoke(fn, argsJSON)`.
 *
 * A bare JavaScriptCore context has no network, storage, timers or DOM. This
 * file only adds URL helpers and a console that records messages for the
 * app's converter tester.
 */
import { SandboxURL, SearchParams } from "../url/polyfill.js";

const g = globalThis as unknown as Record<string, unknown>;
const logs: string[] = [];
const MAX_LOGS = 50;

function record(level: string, args: unknown[]): void {
  if (logs.length >= MAX_LOGS) return;
  const text = args
    .map((a) => {
      if (typeof a === "string") return a;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(" ");
  logs.push(level === "log" ? text.slice(0, 500) : `[${level}] ${text.slice(0, 500)}`);
}

g.URL = SandboxURL;
g.URLSearchParams = SearchParams;
g.console = Object.freeze({
  log: (...a: unknown[]) => record("log", a),
  info: (...a: unknown[]) => record("info", a),
  warn: (...a: unknown[]) => record("warn", a),
  error: (...a: unknown[]) => record("error", a),
  debug: (...a: unknown[]) => record("debug", a),
});

g.__lr_invoke = function invoke(fn: unknown, argsJSON: string): string {
  try {
    if (typeof fn !== "function") return JSON.stringify({ ok: false, error: "The function wasn't found", logs });
    const args = JSON.parse(argsJSON) as unknown[];
    const value = (fn as (...a: unknown[]) => unknown).apply(undefined, args);
    if (value !== null && typeof value === "object" && typeof (value as { then?: unknown }).then === "function") {
      return JSON.stringify({ ok: false, error: "Return a value directly. Async code isn't supported", logs });
    }
    return JSON.stringify({ ok: true, value: value === undefined ? null : value, logs });
  } catch (error) {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return JSON.stringify({ ok: false, error: message, logs });
  }
};
