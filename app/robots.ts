import type { MetadataRoute } from "next";

/**
 * Venue-app robots.
 * Product UI (login, workspace surfaces) is not a public marketing index target.
 * Always noindex; omit sitemap.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/"],
    },
  };
}
