import { NextResponse, type NextRequest } from "next/server";

import { createServerClient } from "@supabase/ssr";

import {
  loginRedirectWithNext,
  safeInternalNextPath as safeNextPath,
} from "@/lib/auth/portal-home";
import { resolveAuthenticatedHomePath } from "@/lib/auth/resolve-home";
import {
  cookieNameForScope,
  isVendorAppPath,
  supabaseProjectRef,
  type AuthSessionScope,
} from "@/lib/auth/session-scope";
import { getSupabaseConfig, isSupabaseConfigured } from "@/lib/env";
import { decideLegalProxyEnforcement } from "@/lib/legal/enforce-legal-in-proxy";
import { shouldSkipLegalEnforcement } from "@/lib/legal/welcome-middleware";
import { isWelcomeAppPath } from "@/lib/legal/welcome-session-scope";

/**
 * Routes that do not require an authenticated session.
 * Exported for unit tests — keep in sync with proxy enforcement below.
 */
export const PUBLIC_PATHS = [
  "/login",
  "/forgot-password", // venue password-reset request (pre-auth)
  "/reset-password",  // venue password-reset completion (recovery session)
  "/auth/confirm",    // Supabase Auth email/PKCE callback (recovery, etc.)
  // Local screenshot helper only — handler returns 404 in production.
  "/dev/local-session",
  "/client/login",   // couple/client portal login
  "/client/accept",  // primary couple invite accept (pre-auth)
  "/client/accept-participant", // delegate invite accept (pre-auth)
  "/vendor/login",   // vendor portal login (isolated cookie jar)
  "/form",           // public venue inquiry forms - /form/{embedKey}
  "/forms",          // purpose-specific Public Forms - /forms/{publicKey}
  "/availability",   // public shareable availability calendar - /availability/{embedKey}
  "/questionnaire",  // public final details forms - /questionnaire/{accessKey}
  "/api/public",     // public API routes - /api/public/inquire, /api/public/questionnaire
  "/api/messaging/inbound",  // Resend inbound email webhook (no user session)
  "/api/leads/email-intake", // Resend inbound webhook for the Email Intake Engine (no user session; verifies its own secret) - found unreachable during Sprint 3 assessment, same allowlist-omission class as the QuickBooks sync cron
  "/api/messaging/webhook",  // Resend delivery webhook (no user session)
  "/api/messaging/sms-inbound", // Twilio inbound SMS webhook (no user session; verifies its own signature)
  "/api/messaging/sms-status",  // Twilio outbound SMS status callback (no user session; verifies its own signature)
  "/api/messaging/a2p-events",  // Twilio Event Streams A2P number-registration webhook (signature + optional Basic Auth)
  "/sign",           // public contract signing - /sign/{token}
  "/brochure",       // D7B - public brochure view - /brochure/{share_token}
  "/api/brochures/public", // D7B - public brochure PDF - /api/brochures/public/{share_token}/pdf
  "/legal",          // public active legal documents - /legal/{document_type}
  "/terms",          // canonical public Venue Subscription Agreement
  "/privacy",        // canonical public Privacy Policy
  "/cookies",        // canonical public Cookie Policy
  "/acceptable-use", // canonical public Acceptable Use Policy
  "/end-user-terms", // canonical public End User Terms (couples)
  "/vendor-terms",   // canonical public Vendor Terms
  "/api/legal",      // public legal metadata (active document ids / versions)
  "/api/internal/legal", // CRM -> legal acceptances - Bearer PRODUCT_SYNC_API_KEY
  "/p",              // client portal workspace - /p/{access_token}
  "/portal/invoices", // couple Docs invoice print — token query auth, no staff session
  "/v",              // vendor portal workspace - /v/{access_token}
  "/vendor/accept",  // vendor invitation claim - accessible before auth
  "/join",           // staff team-invite acceptance - accessible before auth, same shape as /vendor/accept
  "/confirm",        // public tour confirmation link - /confirm/{confirm_token} (email CTA; no staff session)
  "/book",           // public tour scheduling - /book/{tour_embed_key}
  "/offer",          // Booking Journey couple offer accept - /offer/{accept_token}
  "/order",          // couple Event Order document + Approve - /order/{review_token}
  "/w",              // public wedding website - /w/{slug}
  "/qr",             // QR Lead Capture scan-and-redirect - /qr/{code}, plus /qr/inactive
  "/rsvp",           // public RSVP submission - /rsvp/{rsvp_token}
  "/api/portal",        // portal API endpoints - complete tasks, invites, etc.
  "/api/rsvp",          // guest-token-authenticated RSVP API endpoints (concierge, etc.)
  "/api/wedding-website/unlock", // guest password unlock only — no session; not the whole /api/wedding-website tree
  "/api/vendor",        // vendor portal API endpoints
  // Release Readiness Reconciliation remediation: these were previously the
  // bare prefixes "/api/notifications"/"/api/tours", which also matched
  // "/api/notifications/preferences"+"/read" (staff-only, cookie-session)
  // and "/api/tours/outcome"+"/status" (coordinator-only) - safe only by
  // coincidence, since those routes independently check auth internally.
  // Narrowed to exactly the sub-paths that are genuinely meant to be
  // reachable without a session.
  "/api/notifications/process", // notification delivery engine cron/manual-trigger - secret-guarded, not session-guarded
  "/api/tours/book",             // public tour booking widget - embed-key-authenticated, not session-guarded
  "/api/tours/slots",            // public tour slot queries - embed-key-authenticated, not session-guarded
  "/api/digest",                     // daily digest cron (vercel.json) - CRON_SECRET-guarded, not session-guarded
  "/api/communication/scheduled",    // Scheduled Sends cron (vercel.json) - CRON_SECRET-guarded, not session-guarded
  "/api/automation/process",         // Automation engine cron (vercel.json) - CRON_SECRET-guarded, not session-guarded
  "/api/quickbooks/sync/process",    // QuickBooks sync queue cron (vercel.json) - CRON_SECRET-guarded, not session-guarded
  "/api/internal/payments/autopay/process", // Phase 3 due-date autopay cron - CRON_SECRET-guarded, not session-guarded
  "/api/quickbooks/callback",        // Intuit OAuth redirect — must return 302 from the route (not middleware HTML login). Session still verified inside the handler.
  "/api/google-calendar/sync/process", // Google Calendar Wave A sync queue cron - CRON_SECRET-guarded
  "/api/google-calendar/callback",     // Google OAuth redirect — 302; session verified inside handler.
  "/api/facebook/webhook",           // Meta Lead Ads webhook - GET verification handshake + POST delivery, verifies its own signature
  "/api/facebook/sync/process",      // Facebook Lead Ads queue cron (vercel.json) - CRON_SECRET-guarded, not session-guarded
  "/api/facebook/reconcile/process", // Facebook Lead Ads reconciliation poll cron (vercel.json) - CRON_SECRET-guarded, not session-guarded
  "/api/saved-reports/process",      // D7C - scheduled Saved Report delivery cron (vercel.json) - CRON_SECRET-guarded, not session-guarded
  "/api/texting/provision/process",  // Texting self-service Twilio provisioning cron - CRON_SECRET-guarded, not session-guarded
  "/api/webhooks/stripe-connect",    // Stripe Connect webhook - no user session, verifies its own signature (Sprint 4)
  "/api/internal/product-access",    // CRM -> product access lock - Bearer PRODUCT_SYNC_API_KEY, not session-guarded
  "/api/internal/enrollment",        // CRM/Workspace -> venue enrollment + activation bridge - Bearer PRODUCT_SYNC_API_KEY, not session-guarded
  "/api/internal/pricing",           // Phase 3 tier-upgrade evaluate - Bearer PRODUCT_SYNC_API_KEY/CRON_SECRET, not session-guarded
  "/api/health",                     // deployment health check - no session, no secret; read-only, returns booleans only, never data
  // Legal enforcement recovery — static unavailable page; no session/tenant data.
  // Also on LEGAL_ENFORCEMENT_SKIP_PREFIXES so fail-closed redirects cannot loop.
  "/system/legal-unavailable",
  // White Glove pre-login intake — token validated in page/API handlers (not session).
  // Do NOT widen to bare "/onboarding" (Self-Setup intake and other onboarding stay authed).
  "/onboarding/white-glove",
  "/api/onboarding/white-glove",
];

/** Authenticated routes still reachable when the venue SaaS account is suspended. */
const SUSPENDED_ALLOW_PATHS = [
  "/billing/suspended",
  "/api/billing/portal",
  // Restricted recovery: venue data export while SaaS access is suspended.
  "/api/venue/export",
];

function isSuspendedAllowPath(pathname: string): boolean {
  return SUSPENDED_ALLOW_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

/**
 * Public routes need no session, so the only work the Auth round-trips below
 * would do for them is refresh cookies those routes never read. Exact
 * "/login" is the one exception: it reads the venue session to bounce
 * already-signed-in staff to their home page.
 */
export function needsSessionResolution(pathname: string): boolean {
  return !isPublicPath(pathname) || pathname === "/login";
}

/** Cookie name a scope's session lands under, including the venue default. */
function sessionCookieNameForScope(
  scope: AuthSessionScope,
  projectRef: string | null,
): string | null {
  const explicit = cookieNameForScope(scope, projectRef);
  if (explicit) return explicit;
  return projectRef ? `sb-${projectRef}-auth-token` : null;
}

/**
 * Whether the request actually carries a session cookie for this scope.
 * @supabase/ssr splits large sessions across `<name>.0`, `<name>.1`, so a
 * chunk suffix counts. When the name cannot be derived this returns true, so
 * an unrecognised project ref falls back to asking Auth rather than silently
 * treating a real session as absent.
 */
export function hasScopeSessionCookie(
  cookieNames: readonly string[],
  scope: AuthSessionScope,
  projectRef: string | null,
): boolean {
  const name = sessionCookieNameForScope(scope, projectRef);
  if (!name) return true;
  return cookieNames.some(
    (cookieName) => cookieName === name || cookieName.startsWith(`${name}.`),
  );
}

/**
 * Same-origin relative redirect targets only (blocks //evil.com and external URLs).
 * Used for /login?next= after vendor invitation claim and similar flows.
 */
function safeInternalNextPath(raw: string | null, origin: string): string | null {
  const path = safeNextPath(raw);
  if (!path) return null;
  try {
    const url = new URL(path, origin);
    if (url.origin !== origin) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** Forward pathname to Server Components (vendor layout uses this for /vendor/accept). */
function nextWithPathname(request: NextRequest, pathname: string): NextResponse {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", pathname);
  return NextResponse.next({
    request: { headers: requestHeaders },
  });
}

/**
 * Copy Set-Cookie headers from the session-bearing response onto a new one.
 * Redirects / JSON after getUser() must preserve refreshed auth cookies -
 * otherwise a silent JWT refresh is dropped and the next navigation looks logged out.
 * Never clears cookies on legal fail-closed / lock paths.
 */
function withSessionCookies(
  from: NextResponse,
  to: NextResponse,
): NextResponse {
  // Pass the full cookie record so maxAge / path / sameSite survive redirects.
  // Setting only name+value would collapse refreshed auth cookies into session cookies.
  from.cookies.getAll().forEach((cookie) => {
    to.cookies.set(cookie);
  });
  return to;
}

/**
 * Refreshes the Supabase session on every request and enforces route
 * protection. This runs in the Next.js 16 Proxy (formerly Middleware).
 *
 * Behaviour when Supabase is not yet configured (e.g. local dev before
 * infrastructure exists): no session can exist, so protected routes redirect to
 * the login screen and public routes are served normally. The app still runs.
 */
export async function updateSession(
  request: NextRequest,
): Promise<NextResponse> {
  const { pathname } = request.nextUrl;

  // Carry the authorized operator venue on workspace navigations that drop the query.
  // Cookie is a hint; the server context remains authoritative and fails closed later.
  //
  // Do NOT auto-exit on GET /admin*. That used to redirect every HQ hit to
  // /api/hq-operator/exit, which ended White Glove sessions within seconds via
  // RSC revalidation / parallel HQ tabs / prefetch — then Setup Hub fell back
  // to the operator's ordinary venue (e.g. Meadowbrook). Ending the session is
  // explicit: Return to HQ (endOperatorConfigureAction) or /api/hq-operator/exit.
  {
    const operatorVenue = request.cookies.get("htc_operator_venue")?.value?.trim() || "";
    const requested = request.nextUrl.searchParams.get("hqVenue")?.trim() || "";
    if (
      request.method === "GET" &&
      operatorVenue &&
      !requested &&
      !pathname.startsWith("/admin") &&
      !pathname.startsWith("/api") &&
      !pathname.startsWith("/login") &&
      !pathname.startsWith("/auth")
    ) {
      const next = request.nextUrl.clone();
      next.searchParams.set("hqVenue", operatorVenue);
      return NextResponse.redirect(next);
    }
  }

  // Stage 1F — HTC support session mutation gate (cookie hint; DB mode is source of truth for data).
  {
    const { supportMutationBlocked } = await import(
      "@/lib/htc-support/mutation-guard"
    );
    const mode = request.cookies.get("htc_support_mode")?.value?.trim() || null;
    const gate = supportMutationBlocked({
      method: request.method,
      pathname,
      mode,
    });
    if (gate.blocked) {
      return NextResponse.json(
        { error: gate.reason || "Forbidden in support session", code: "support_readonly" },
        { status: 403 },
      );
    }
  }

  {
    const { operatorMutationBlocked } = await import("@/lib/onboarding/operator-context");
    const operatorCookie = request.cookies.get("htc_operator_venue")?.value?.trim() || null;
    const gate = operatorMutationBlocked({
      method: request.method,
      pathname,
      operatorCookie,
    });
    if (gate.blocked) {
      return NextResponse.json(
        { error: gate.reason || "Forbidden during White Glove configuration", code: "operator_blocked" },
        { status: 403 },
      );
    }
  }

  // Without credentials, treat every visitor as unauthenticated.
  if (!isSupabaseConfigured) {
    if (isPublicPath(pathname)) {
      return nextWithPathname(request, pathname);
    }
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    return NextResponse.redirect(loginUrl);
  }

  // Nothing below this point applies to a public route, and every Auth call it
  // would make is a network round-trip to Supabase. Health checks, portal token
  // polling, webhooks and cron ticks all land here, and that traffic dominated
  // the 2026-09-28 refresh storm. Short-circuit before touching Auth at all.
  if (!needsSessionResolution(pathname)) {
    return nextWithPathname(request, pathname);
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", pathname);
  const hqVenue = request.nextUrl.searchParams.get("hqVenue")?.trim();
  if (hqVenue) requestHeaders.set("x-hq-venue", hqVenue);
  else requestHeaders.delete("x-hq-venue");

  let supabaseResponse = NextResponse.next({
    request: { headers: requestHeaders },
  });

  const { url, anonKey } = getSupabaseConfig();
  // Never mark cookies Secure over HTTP — browser drops them on subsequent requests.
  // Covers localhost dev AND HTTP-only staging/sandbox environments.
  const isLocalHttp =
    request.nextUrl.protocol === "http:" ||
    request.nextUrl.hostname === "localhost" ||
    request.nextUrl.hostname === "127.0.0.1";

  const projectRef = supabaseProjectRef(url);

  function makeScopedClient(scope: AuthSessionScope) {
    const cookieName = cookieNameForScope(scope, projectRef);
    return createServerClient(url, anonKey, {
      cookieOptions: {
        path: "/",
        sameSite: "lax",
        // Intuit: session cookies Secure + HttpOnly (local HTTP keeps secure off).
        secure: isLocalHttp ? false : true,
        httpOnly: true,
        ...(cookieName ? { name: cookieName } : null),
      },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          const prior = supabaseResponse.cookies.getAll();
          supabaseResponse = NextResponse.next({
            request: { headers: requestHeaders },
          });
          prior.forEach((cookie) => {
            supabaseResponse.cookies.set(cookie.name, cookie.value);
          });
          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, {
              ...options,
              httpOnly: true,
              sameSite: options?.sameSite ?? "lax",
              ...(isLocalHttp ? { secure: false } : { secure: true }),
            });
          });
        },
      },
    });
  }

  // Refresh venue + vendor + client cookie jars independently so one portal
  // sign-in never collapses another.
  const venueSupabase = makeScopedClient("venue");
  const vendorSupabase = makeScopedClient("vendor");

  // IMPORTANT: getUser() revalidates the token against Supabase Auth over the
  // network every time it is called, and a jar with no cookie can only ever
  // resolve to a null user. Asking regardless cost three Auth round-trips on
  // every matched request — link prefetches included — and let concurrent
  // requests carrying one expired session all race the same refresh token,
  // which Supabase rejects with 409 "Too many concurrent token refresh
  // requests on the same session or refresh token".
  const cookieNames = request.cookies.getAll().map((cookie) => cookie.name);
  async function resolveUser(
    client: ReturnType<typeof makeScopedClient>,
    scope: AuthSessionScope,
  ) {
    if (!hasScopeSessionCookie(cookieNames, scope, projectRef)) return null;
    const { data } = await client.auth.getUser();
    return data.user;
  }

  const [venueUser, vendorUser] = await Promise.all([
    resolveUser(venueSupabase, "venue"),
    resolveUser(vendorSupabase, "vendor"),
  ]);

  // Warm the client jar only when it actually holds a session, so it writes
  // refreshed cookies via setAll without costing a round-trip otherwise.
  if (hasScopeSessionCookie(cookieNames, "client", projectRef)) {
    await makeScopedClient("client").auth.getUser();
  }

  const vendorPath = isVendorAppPath(pathname);

  // HTC support into the real vendor portal uses the venue (HQ) jar +
  // htc_support_context — there is no vendor-jar session by design.
  const htcSupportVendor =
    Boolean(venueUser) &&
    request.cookies.get("htc_support_portal")?.value === "vendor" &&
    Boolean(request.cookies.get("htc_support_mode")?.value?.trim());

  if (vendorPath && !vendorUser && !htcSupportVendor) {
    const next = `${pathname}${request.nextUrl.search || ""}`;
    const loginUrl = new URL("/vendor/login", request.nextUrl.origin);
    const safe = safeInternalNextPath(next, request.nextUrl.origin);
    if (safe) loginUrl.searchParams.set("next", safe);
    return withSessionCookies(
      supabaseResponse,
      NextResponse.redirect(loginUrl),
    );
  }

  // Shared Welcome is not public, but must accept:
  // - venue session (venue Welcome)
  // - vendor session (vendor Welcome after legal redirect)
  // - couple portal token (?token=) without either cookie
  // Do not add /welcome to PUBLIC_PATHS.
  const welcomePath = isWelcomeAppPath(pathname);
  const welcomeCoupleToken =
    welcomePath && Boolean(request.nextUrl.searchParams.get("token")?.trim());

  if (!venueUser && !vendorPath && !isPublicPath(pathname)) {
    if (welcomePath && (vendorUser || welcomeCoupleToken)) {
      // Allow through — page/API resolve the correct jar.
    } else if (pathname.startsWith("/api/admin")) {
      // HQ APIs must not HTML-redirect to /login — clients expect JSON 401
      // (parallel to non-HQ 403 JSON above). Never leak signed material URLs.
      return withSessionCookies(
        supabaseResponse,
        NextResponse.json({ error: "unauthorized" }, { status: 401 }),
      );
    } else {
      const loginPath = loginRedirectWithNext(
        pathname,
        request.nextUrl.search,
      );
      return withSessionCookies(
        supabaseResponse,
        NextResponse.redirect(new URL(loginPath, request.nextUrl.origin)),
      );
    }
  }

  // Path-scoped principal for legal enforcement. /welcome itself is skipped
  // by shouldSkipLegalEnforcement; normal vendor app paths use the vendor jar.
  // HTC vendor support uses the HQ venue jar (see htcSupportVendor above).
  const user = vendorPath && !htcSupportVendor ? vendorUser : venueUser;
  const supabase = vendorPath && !htcSupportVendor ? vendorSupabase : venueSupabase;

  // Wevenu HQ (/admin/* and /api/admin/*) - defense in depth alongside the
  // layout-level check in app/admin/layout.tsx. See
  // docs/wevenu-hq-architecture.md section 5.
  if (venueUser && (pathname.startsWith("/admin") || pathname.startsWith("/api/admin"))) {
    const { data: isAdmin } = await venueSupabase.rpc("is_hq_admin");
    if (!isAdmin) {
      if (pathname.startsWith("/api/admin")) {
        return withSessionCookies(
          supabaseResponse,
          NextResponse.json({ error: "Forbidden" }, { status: 403 }),
        );
      }
      const dashboardUrl = request.nextUrl.clone();
      dashboardUrl.pathname = "/dashboard";
      return withSessionCookies(
        supabaseResponse,
        NextResponse.redirect(dashboardUrl),
      );
    }
    // HQ admins skip venue suspend hard-lock.
    return supabaseResponse;
  }

  // CRM Suspend / unpaid dunning hard-lock - venue staff cannot use the app.
  // Vendor portal paths use a separate session and are not venue-suspended here.
  if (venueUser && !vendorPath && !isPublicPath(pathname)) {
    const { data: venueLock, error: venueLockError } = await venueSupabase
      .from("venues")
      .select("access_disabled, account_status")
      .maybeSingle<{
        access_disabled: boolean | null;
        account_status: string | null;
      }>();

    const isLocked =
      !venueLockError &&
      Boolean(
        venueLock &&
          (venueLock.access_disabled === true ||
            venueLock.account_status === "suspended"),
      );

    if (isLocked && !isSuspendedAllowPath(pathname)) {
      if (pathname.startsWith("/api/")) {
        return withSessionCookies(
          supabaseResponse,
          NextResponse.json(
            {
              error:
                "Subscription inactive. Update your payment method to restore access.",
              code: "account_suspended",
            },
            { status: 403 },
          ),
        );
      }
      const suspendedUrl = request.nextUrl.clone();
      suspendedUrl.pathname = "/billing/suspended";
      return withSessionCookies(
        supabaseResponse,
        NextResponse.redirect(suspendedUrl),
      );
    }
  }

  // Legal Acceptance Middleware (WP4) - one enforcement path for returning
  // users + signup/setup. Compliant users pass through unchanged.
  // Fail-closed on enforcement infra failure never clears cookies.
  if (
    user &&
    !isPublicPath(pathname) &&
    !shouldSkipLegalEnforcement(pathname)
  ) {
    const activeVenueId = vendorPath
      ? null
      : request.cookies.get("htc_active_venue_id")?.value?.trim() || null;
    const legalDecision = await decideLegalProxyEnforcement({
      user,
      pathname,
      search: request.nextUrl.search,
      supabase,
      prefer: vendorPath && !htcSupportVendor ? "vendor" : "venue",
      activeVenueId,
    });
    if (legalDecision.action === "redirect_welcome") {
      return withSessionCookies(
        supabaseResponse,
        NextResponse.redirect(
          new URL(legalDecision.welcomePath, request.nextUrl.origin),
        ),
      );
    }
    if (legalDecision.action === "unavailable") {
      return withSessionCookies(
        supabaseResponse,
        NextResponse.redirect(
          new URL(legalDecision.recoveryPath, request.nextUrl.origin),
        ),
      );
    }
    if (legalDecision.action === "block_api") {
      const unavailable =
        legalDecision.code === "legal_enforcement_unavailable";
      return withSessionCookies(
        supabaseResponse,
        NextResponse.json(
          {
            error: unavailable
              ? "Legal compliance check is temporarily unavailable. Please try again shortly."
              : "Legal acceptance required.",
            code: legalDecision.code,
            welcomePath: legalDecision.welcomePath,
          },
          { status: unavailable ? 503 : 403 },
        ),
      );
    }
  }

  // Only redirect logged-in venue users away from /login.
  if (venueUser && pathname === "/login") {
    // Post-purchase activation must never reuse an existing venue session.
    // Otherwise a browser already signed in as Account A (e.g. Fancy) lands
    // in Account A after activating a purchase for Account B, and B's
    // onboarding handoff stays unconsumed.
    if (request.nextUrl.searchParams.get("activated") === "1") {
      await venueSupabase.auth.signOut();
      // Drop any stale active-venue cookie from the prior account so a Fancy
      // (or other) context cannot outlive the cleared session.
      supabaseResponse.cookies.set("htc_active_venue_id", "", {
        path: "/",
        maxAge: 0,
      });
      return supabaseResponse;
    }

    const { data: lockedVenue } = await venueSupabase
      .from("venues")
      .select("access_disabled, account_status")
      .maybeSingle<{
        access_disabled: boolean | null;
        account_status: string | null;
      }>();
    if (
      lockedVenue &&
      (lockedVenue.access_disabled === true ||
        lockedVenue.account_status === "suspended")
    ) {
      const suspendedUrl = request.nextUrl.clone();
      suspendedUrl.pathname = "/billing/suspended";
      return withSessionCookies(
        supabaseResponse,
        NextResponse.redirect(suspendedUrl),
      );
    }

    const nextRaw = request.nextUrl.searchParams.get("next");
    const safeNext = safeInternalNextPath(nextRaw, request.nextUrl.origin);
    // Never send venue login into vendor accept — that belongs on /vendor/login.
    const nextForVenue =
      safeNext && safeNext.startsWith("/vendor") ? null : safeNext;
    const home = await resolveAuthenticatedHomePath(venueSupabase, venueUser.id, {
      next: nextForVenue,
      prefer: "venue",
    });
    return withSessionCookies(
      supabaseResponse,
      NextResponse.redirect(new URL(home, request.nextUrl.origin)),
    );
  }

  return supabaseResponse;
}
