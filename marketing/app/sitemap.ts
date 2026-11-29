import type { MetadataRoute } from "next";

import { isMarketingSearchNonPublic } from "@/lib/marketing/search-visibility";

/**
 * Public marketing sitemap only.
 * Excludes API routes, tokenized offer links, preview labs, concepts,
 * checkout success, redirect-only URLs (/about, /our-first-friends),
 * and app/workspace/portal hosts (separate origins).
 *
 * Sandbox returns an empty sitemap — non-public demonstration host.
 */
const SITE = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
  process.env.NEXT_PUBLIC_MARKETING_URL?.trim() ||
  "https://hellotocheers.com"
).replace(/\/$/, "");

const PUBLIC_PATHS = [
  "/",
  "/our-story",
  "/product",
  "/features",
  "/getting-started",
  "/pricing",
  "/trust",
  "/walkthrough",
  "/contact",
  "/welcome-back",
  "/support",
  "/sms-opt-in",
  "/privacy",
  "/terms",
  "/end-user-terms",
  "/vendor-terms",
  "/cookie-policy",
  "/cookies",
  "/acceptable-use",
] as const;

export default function sitemap(): MetadataRoute.Sitemap {
  if (isMarketingSearchNonPublic()) {
    return [];
  }

  const lastModified = new Date();
  return PUBLIC_PATHS.map((path) => ({
    url: path === "/" ? SITE : `${SITE}${path}`,
    lastModified,
    changeFrequency: path === "/" || path === "/pricing" ? "weekly" : "monthly",
    priority: path === "/" ? 1 : path === "/pricing" || path === "/product" ? 0.9 : 0.7,
  }));
}
