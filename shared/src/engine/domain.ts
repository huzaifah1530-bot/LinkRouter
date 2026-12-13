/**
 * Domain matching. Kept free of dependencies so the Safari content script can
 * bundle it without pulling in the rest of the engine.
 */

/** Subdomains every domain includes automatically. */
export const AUTOMATIC_SUBDOMAINS = ["www.", "m.", "mobile."] as const;

/** Turns user input like "https://www.YouTube.com/watch" into "youtube.com". */
export function normalizeDomainInput(value: string): string {
  let d = value.trim().toLowerCase();
  d = d.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  d = d.split(/[/?#]/)[0] ?? "";
  d = d.replace(/^[^@]*@/, "");
  d = d.replace(/:\d+$/, "");
  d = d.replace(/\.$/, "");
  if (d.startsWith("www.")) d = d.slice(4);
  return d;
}

/**
 * Does `host` belong to `domain`?
 * - "youtube.com" matches youtube.com, www.youtube.com, m.youtube.com, mobile.youtube.com
 * - "*.youtube.com" matches youtube.com and every subdomain
 */
export function hostMatchesDomain(host: string, domain: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  const d = normalizeDomainInput(domain);
  if (d === "") return false;
  if (d.startsWith("*.")) {
    const base = d.slice(2);
    return h === base || h.endsWith(`.${base}`);
  }
  if (h === d) return true;
  return AUTOMATIC_SUBDOMAINS.some((prefix) => h === `${prefix}${d}`);
}

export function hostMatchesAny(host: string, domains: readonly string[]): boolean {
  return domains.some((d) => hostMatchesDomain(host, d));
}
