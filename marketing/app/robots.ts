import type { MetadataRoute } from "next";

import { isMarketingSearchNonPublic } from "@/lib/marketing/search-visibility";

const SITE = (
  process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
  process.env.NEXT_PUBLIC_MARKETING_URL?.trim() ||
  "https://hellotocheers.com"
).replace(/\/$/, "");

/**
 * Marketing-host robots only.
 *
 * Production: allow public pages; disallow preview labs, concepts, tokenized offers, API.
 * Sandbox: Allow crawl so Google can observe meta/X-Robots noindex on HTML (do not
 * Disallow:/ alone for already-indexed URLs). Omit sitemap. Do not advertise Host.
 */
export default function robots(): MetadataRoute.Robots {
  if (isMarketingSearchNonPublic()) {
    return {
      rules: {
        userAgent: "*",
        // Allow fetch of HTML so noindex meta / X-Robots-Tag are observable.
        allow: "/",
        disallow: ["/api/"],
      },
      // No sitemap / host — Sandbox is not a public search origin.
    };
  }

  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        "/api/",
        "/custom-offer/",
        "/features/showroom-preview",
        "/concepts/",
        "/pricing/success",
      ],
    },
    sitemap: `${SITE}/sitemap.xml`,
    host: SITE.replace(/^https?:\/\//, ""),
  };
}
