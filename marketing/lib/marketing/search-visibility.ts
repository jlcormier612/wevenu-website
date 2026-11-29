/**
 * Environment-specific search visibility for the marketing host.
 *
 * Sandbox marketing must not appear in public search results.
 * Production apex (hellotocheers.com) remains indexable.
 *
 * Detection uses configured public URLs / HTC_ENVIRONMENT — not request Host
 * alone — so Production never inherits Sandbox noindex from a mistaken Host header.
 */

const PRODUCTION_APEX = "https://hellotocheers.com";

function configuredMarketingSiteUrl(): string {
  return (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_MARKETING_URL?.trim() ||
    PRODUCTION_APEX
  ).replace(/\/$/, "");
}

function envName(): string {
  return (
    process.env.HTC_ENVIRONMENT?.trim() ||
    process.env.EnvironmentName?.trim() ||
    ""
  ).toLowerCase();
}

/**
 * True when this marketing build/runtime is a non-production demonstration host.
 */
export function isMarketingSearchNonPublic(): boolean {
  if (envName() === "sandbox") return true;
  const site = configuredMarketingSiteUrl().toLowerCase();
  if (site.includes("sandbox.hellotocheers.com")) return true;
  if (site.includes("localhost") || site.includes("127.0.0.1")) return true;
  return false;
}

/** Public Production apex for canonical consolidation when Sandbox is noindexed. */
export function marketingPublicCanonicalBase(): string {
  if (isMarketingSearchNonPublic()) return PRODUCTION_APEX;
  return configuredMarketingSiteUrl() || PRODUCTION_APEX;
}

export function marketingSiteUrlForMetadata(): string {
  // metadataBase / OG on Sandbox still use the Sandbox origin for asset resolution,
  // but robots + canonicals use search-visibility helpers separately.
  return configuredMarketingSiteUrl();
}
