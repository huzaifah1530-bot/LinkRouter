import type { Evidence, RoutingProfileInput } from "../schema/profile.js";

/** One entry of the built-in application catalogue. */
export interface CatalogueApp {
  id: string;
  name: string;
  category: string;
  description: string;
  /** Primary URL scheme. Also used for "is it installed?" checks on iOS. */
  scheme: string;
  extraSchemes: string[];
  /** Informational only. */
  bundleIdentifier?: string;
  domains: string[];
  /** SF Symbol name used for the app's tile. */
  symbol: string;
  color: string;
  iconURL?: string;
  deepLinks: Array<{ name: string; example: string }>;
  /** Known gaps and caveats shown before adding the app. */
  compatibility: string[];
  evidence: Evidence[];
  defaultProfile: RoutingProfileInput;
}

export interface CatalogueFile {
  formatVersion: 1;
  generatedAt: string;
  apps: CatalogueApp[];
}
