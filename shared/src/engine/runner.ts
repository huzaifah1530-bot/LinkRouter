/**
 * The engine never executes profile JavaScript itself. It asks a CodeRunner,
 * which each platform implements with a real sandbox:
 *   - iOS app and Safari extension: a fresh JavaScriptCore context with a time limit
 *   - backend: none (code is only syntax-checked, never run)
 */
export type CodeKind = "convert" | "shouldSwap";

export type CodeRunResult =
  | { ok: true; value: unknown; logs?: string[] }
  | { ok: false; error: string; logs?: string[] };

export interface CodeRunner {
  run(kind: CodeKind, code: string, entry: string, args: unknown[], timeoutMs: number): CodeRunResult;
}

/** A runner for environments that can't run code. Every call fails safely. */
export const NO_CODE_RUNNER: CodeRunner = {
  run: () => ({ ok: false, error: "JavaScript isn't available here" }),
};

const IDENT = "[A-Za-z_$][A-Za-z0-9_$]*";

/**
 * Finds the function to call. Prefers `preferred` ("convert" / "shouldSwap"),
 * otherwise the first top-level `function name(` or `const name = (...) =>`.
 */
export function findEntryPoint(code: string, preferred: string): string | null {
  const declares = (name: string) =>
    new RegExp(`(^|[^A-Za-z0-9_$.])function\\s*\\*?\\s*${name}\\s*\\(`).test(code) ||
    new RegExp(`(^|[^A-Za-z0-9_$.])(const|let|var)\\s+${name}\\s*=`).test(code);
  if (declares(preferred)) return preferred;
  const fn = new RegExp(`(?:^|[^A-Za-z0-9_$.])function\\s+(${IDENT})\\s*\\(`).exec(code);
  if (fn?.[1]) return fn[1];
  const arrow = new RegExp(`(?:^|[^A-Za-z0-9_$.])(?:const|let|var)\\s+(${IDENT})\\s*=\\s*(?:async\\s*)?(?:function|\\(|${IDENT}\\s*=>)`).exec(code);
  if (arrow?.[1]) return arrow[1];
  return null;
}
