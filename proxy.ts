import { type NextRequest } from "next/server";

import { updateSession } from "@/integrations/supabase/proxy";
import { isAppHostSearchNonPublic } from "@/lib/search-visibility/app-host";

/**
 * Next.js 16 Proxy (formerly Middleware). Runs before routes are rendered to
 * refresh the Supabase session and enforce authentication on protected routes.
 *
 * Also emits X-Robots-Tag for app hosts so crawlers observe noindex
 * (especially Sandbox URLs already present in Search Console).
 */
export async function proxy(request: NextRequest) {
  const { closedClientApiResponse } = await import("@/lib/venue/closed-client-surface");
  const closed = await closedClientApiResponse(request);
  if (closed) return closed;
  const response = await updateSession(request);
  if (isAppHostSearchNonPublic()) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico, robots.txt, sitemap.xml (metadata files)
     * - public asset files (svg, png, jpg, etc.)
     */
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|mjs)$).*)",
  ],
};
