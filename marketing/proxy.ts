import { NextResponse, type NextRequest } from "next/server";

import { isMarketingSearchNonPublic } from "@/lib/marketing/search-visibility";

/**
 * Marketing site has no session auth. Pass-through proxy so raising
 * turbopack.root to the monorepo parent does not pick up the product
 * app's Supabase session proxy.
 *
 * Also canonicalizes www → apex (C1 AWS hosting consolidation).
 * Sandbox: emit X-Robots-Tag so crawlers observe noindex without relying
 * solely on robots.txt Disallow.
 */
export function proxy(request: NextRequest) {
  const host = request.headers.get("host")?.split(":")[0]?.toLowerCase() ?? "";
  if (host === "www.hellotocheers.com") {
    const url = request.nextUrl.clone();
    url.protocol = "https:";
    url.host = "hellotocheers.com";
    url.port = "";
    return NextResponse.redirect(url, 308);
  }

  const res = NextResponse.next();
  // Prefer configured deploy env / SITE_URL (build-time for marketing ECS).
  // Also treat Sandbox Host as a belt-and-suspenders signal for HTML responses.
  const hostIsSandbox =
    host === "sandbox.hellotocheers.com" || host.endsWith(".sandbox.hellotocheers.com");
  if (isMarketingSearchNonPublic() || hostIsSandbox) {
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return res;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
