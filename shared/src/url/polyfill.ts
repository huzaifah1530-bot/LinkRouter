/**
 * WHATWG-style `URL` and `URLSearchParams` classes built on the engine's own
 * parser. Converters run in a bare JavaScriptCore context that has no URL
 * class, so the sandbox installs these as globals. They cover what converters
 * normally use: reading parts, `searchParams`, and building new URLs.
 */
import {
  hostOf,
  parseQuery,
  parseURL,
  resolveURL,
  serializeQuery,
  serializeURL,
  type ParsedURL,
} from "./parse.js";

type Init = string | Array<[string, string]> | Record<string, string> | SearchParams | undefined;

export class SearchParams {
  private pairs: Array<[string, string]> = [];
  /** @internal Called whenever the list changes so a parent URL can update. */
  onChange: (() => void) | null = null;

  constructor(init?: Init) {
    if (init === undefined || init === null) return;
    if (typeof init === "string") this.pairs = parseQuery(init);
    else if (init instanceof SearchParams) this.pairs = init.pairs.map(([k, v]) => [k, v]);
    else if (Array.isArray(init)) this.pairs = init.map(([k, v]) => [String(k), String(v)]);
    else this.pairs = Object.keys(init).map((k) => [k, String((init as Record<string, string>)[k])]);
  }

  /** @internal */
  replaceAll(pairs: Array<[string, string]>): void {
    this.pairs = pairs;
  }

  get size(): number {
    return this.pairs.length;
  }
  get(name: string): string | null {
    const found = this.pairs.find(([k]) => k === name);
    return found ? found[1] : null;
  }
  getAll(name: string): string[] {
    return this.pairs.filter(([k]) => k === name).map(([, v]) => v);
  }
  has(name: string): boolean {
    return this.pairs.some(([k]) => k === name);
  }
  set(name: string, value: string): void {
    const index = this.pairs.findIndex(([k]) => k === name);
    if (index < 0) this.pairs.push([name, String(value)]);
    else {
      this.pairs[index] = [name, String(value)];
      this.pairs = this.pairs.filter(([k], i) => k !== name || i === index);
    }
    this.onChange?.();
  }
  append(name: string, value: string): void {
    this.pairs.push([name, String(value)]);
    this.onChange?.();
  }
  delete(name: string): void {
    this.pairs = this.pairs.filter(([k]) => k !== name);
    this.onChange?.();
  }
  sort(): void {
    this.pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    this.onChange?.();
  }
  forEach(callback: (value: string, key: string, parent: SearchParams) => void): void {
    for (const [k, v] of this.pairs.slice()) callback(v, k, this);
  }
  keys(): IterableIterator<string> {
    return this.pairs.map(([k]) => k)[Symbol.iterator]();
  }
  values(): IterableIterator<string> {
    return this.pairs.map(([, v]) => v)[Symbol.iterator]();
  }
  entries(): IterableIterator<[string, string]> {
    return this.pairs.map(([k, v]) => [k, v] as [string, string])[Symbol.iterator]();
  }
  [Symbol.iterator](): IterableIterator<[string, string]> {
    return this.entries();
  }
  toString(): string {
    return serializeQuery(this.pairs);
  }
}

export class SandboxURL {
  private parts: ParsedURL;
  private params: SearchParams;

  constructor(input: string, base?: string) {
    this.parts = resolveURL(String(input), base === undefined ? undefined : String(base));
    this.params = new SearchParams(this.parts.search);
    this.params.onChange = () => {
      const q = this.params.toString();
      this.parts.search = q ? `?${q}` : "";
    };
  }

  static canParse(input: string, base?: string): boolean {
    try {
      resolveURL(String(input), base === undefined ? undefined : String(base));
      return true;
    } catch {
      return false;
    }
  }

  get href(): string {
    return serializeURL(this.parts);
  }
  set href(value: string) {
    this.parts = parseURL(value);
    this.params.replaceAll(parseQuery(this.parts.search));
  }
  get protocol(): string {
    return `${this.parts.scheme}:`;
  }
  set protocol(value: string) {
    this.parts.scheme = String(value).replace(/:$/, "").toLowerCase();
  }
  get origin(): string {
    return this.parts.hasAuthority ? `${this.parts.scheme}://${hostOf(this.parts)}` : "null";
  }
  get username(): string {
    return this.parts.username;
  }
  get password(): string {
    return this.parts.password;
  }
  get host(): string {
    return hostOf(this.parts);
  }
  get hostname(): string {
    return this.parts.hostname;
  }
  set hostname(value: string) {
    this.parts.hostname = String(value).toLowerCase();
  }
  get port(): string {
    return this.parts.port;
  }
  set port(value: string) {
    this.parts.port = String(value);
  }
  get pathname(): string {
    return this.parts.pathname;
  }
  set pathname(value: string) {
    const v = String(value);
    this.parts.pathname = this.parts.hasAuthority && !v.startsWith("/") ? `/${v}` : v;
  }
  get search(): string {
    return this.parts.search;
  }
  set search(value: string) {
    const v = String(value);
    this.parts.search = v === "" || v === "?" ? "" : v.startsWith("?") ? v : `?${v}`;
    this.params.replaceAll(parseQuery(this.parts.search));
  }
  get searchParams(): SearchParams {
    return this.params;
  }
  get hash(): string {
    return this.parts.hash;
  }
  set hash(value: string) {
    const v = String(value);
    this.parts.hash = v === "" || v === "#" ? "" : v.startsWith("#") ? v : `#${v}`;
  }
  toString(): string {
    return this.href;
  }
  toJSON(): string {
    return this.href;
  }
}
