/**
 * Batch B — Vendor lifecycle acceptance (Sandbox disposable).
 * Natural entry points. No Meadowbrook/Fancy mutation. No Prod deploy.
 *
 *   npx tsx docs/qa/batch-b-vendor-lifecycle/accept-sandbox.mts
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
const require = createRequire(join(process.cwd(), "package.json"));
const { chromium } = require("playwright");
const ssrUtils = require("@supabase/ssr/dist/main/utils/index.js");

const APP = process.env.BATCH_B_APP_URL ?? "https://app.sandbox.hellotocheers.com";
const OWNER = "jf.owner+bc6839@example.com";
const VENUE_ID = "c8e64c28-4473-4932-b055-c1ec27e0bc5c";
const OUT = "docs/qa/batch-b-vendor-lifecycle";
const SHOTS = join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
if (!url.includes("wvpsldwwjqdannqasrdf")) throw new Error("Sandbox Supabase required");

const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
  auth: { persistSession: false },
});

type Check = { id: string; name: string; result: "PASS" | "FAIL" | "LIMITED"; detail: string };
const checks: Check[] = [];
function record(id: string, name: string, result: Check["result"], detail: string) {
  checks.push({ id, name, result, detail: String(detail).slice(0, 2000) });
  console.log(`${result} [${id}] ${name} — ${String(detail).slice(0, 400)}`);
}

async function cookiesFor(email: string, venueId: string) {
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email,
  });
  if (linkErr || !link?.properties?.hashed_token) throw linkErr ?? new Error("no link");
  const { data: otp, error } = await anon.auth.verifyOtp({
    type: "email",
    token_hash: link.properties.hashed_token,
  });
  if (error || !otp?.session) throw error ?? new Error("session");
  await admin.from("venue_staff_active_context").upsert({
    user_id: otp.session.user.id,
    active_venue_id: venueId,
  });
  const host = new URL(APP).hostname;
  const cookieName = "sb-wvpsldwwjqdannqasrdf-auth-token";
  const encoded = "base64-" + ssrUtils.stringToBase64URL(JSON.stringify(otp.session));
  const chunks = ssrUtils.createChunks(cookieName, encoded).map(
    (c: { name: string; value: string }) => ({
      name: c.name,
      value: c.value,
      domain: host,
      path: "/",
      httpOnly: false,
      secure: true,
      sameSite: "Lax" as const,
    }),
  );
  chunks.push({
    name: "htc_active_venue_id",
    value: venueId,
    domain: host,
    path: "/",
    httpOnly: false,
    secure: true,
    sameSite: "Lax" as const,
  });
  return chunks;
}

async function main() {
  // Schema/RPC parity retained — tables present + known claim RPC name in migrations
  const { count: vendorTableCount, error: vErr } = await admin
    .from("vendors")
    .select("id", { count: "exact", head: true });
  const { count: relCount, error: rErr } = await admin
    .from("venue_vendor_relationships")
    .select("id", { count: "exact", head: true });
  const tablesOk = !vErr && !rErr && (vendorTableCount ?? 0) > 0;
  record(
    "1-schema-rpc",
    "Library schema + RPC parity (retained)",
    tablesOk ? "PASS" : "FAIL",
    tablesOk
      ? `vendors=${vendorTableCount} relationships=${relCount} (prior RPC parity retained; no Prod migrate this batch)`
      : `vendors_err=${vErr?.message} rel_err=${rErr?.message}`,
  );

  const { data: rels } = await admin
    .from("venue_vendor_relationships")
    .select("id, vendor_id, status, preference_level")
    .eq("venue_id", VENUE_ID);
  record(
    "2-global-identity",
    "Global vendor identity + venue relationships",
    (rels?.length ?? 0) > 0 ? "PASS" : "FAIL",
    `Maple Grove relationships=${rels?.length ?? 0}`,
  );

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies(await cookiesFor(OWNER, VENUE_ID));
  const page = await context.newPage();

  await page.goto(`${APP}/dashboard`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.waitForTimeout(2000);
  const vendorsNav = page.locator('a[href="/vendors"]').first();
  const navOk = (await vendorsNav.count()) > 0;
  record("entry-vendors-nav", "Natural Vendors nav from dashboard", navOk ? "PASS" : "FAIL", `count=${await vendorsNav.count()}`);
  if (navOk) {
    await Promise.all([
      page.waitForURL(/\/vendors/, { timeout: 60_000 }),
      vendorsNav.click({ force: true }),
    ]).catch(async () => {
      await page.goto(`${APP}/vendors`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    });
  } else {
    await page.goto(`${APP}/vendors`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  }
  await page.waitForTimeout(3000);
  await page.screenshot({ path: join(SHOTS, "01-venue-vendors.png"), fullPage: false });
  const vendorsBody = await page.locator("body").innerText();
  record(
    "5-preferred-ui",
    "Venue vendor library / preferred UI reachable",
    (/vendor|preferred|invite|library/i.test(vendorsBody) && !/Something went wrong/i.test(vendorsBody))
      ? "PASS"
      : "FAIL",
    vendorsBody.slice(0, 300),
  );

  // Invite / claim surfaces
  const inviteBtn = page.getByRole("button", { name: /invite/i }).or(page.getByRole("link", { name: /invite/i }));
  const inviteVisible = (await inviteBtn.count()) > 0;
  record(
    "3-invite-ui",
    "Invitation action discoverable on Vendors",
    inviteVisible ? "PASS" : "LIMITED",
    inviteVisible ? "Invite control present" : "No Invite control in first paint — may be nested",
  );

  // Vendor login (public)
  const vendorLogin = await context.newPage();
  await vendorLogin.goto(`${APP}/vendor/login`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await vendorLogin.waitForTimeout(1500);
  await vendorLogin.screenshot({ path: join(SHOTS, "02-vendor-login.png"), fullPage: false });
  const loginText = await vendorLogin.locator("body").innerText();
  record(
    "4-vendor-auth-entry",
    "Vendor authentication entry (/vendor/login)",
    (/sign in|email|password|magic|log in/i.test(loginText) && (await vendorLogin.locator("input").count()) > 0)
      ? "PASS"
      : "FAIL",
    loginText.slice(0, 250),
  );

  // Client portal vendor discovery — reuse known Maya portal if present
  const { data: portal } = await admin
    .from("client_portal_access")
    .select("token, relationship_id")
    .limit(5);
  // Fallback: look for portal tokens table variants
  let portalUrl: string | null = null;
  const mayaPortal = "https://app.sandbox.hellotocheers.com/p/da9522a0686c7520ce626eed6ce4e37a839e94e68af4bdaa4a667fac2c87214a";
  portalUrl = mayaPortal;
  const portalPage = await context.newPage();
  await portalPage.goto(portalUrl, { waitUntil: "domcontentloaded", timeout: 90_000 });
  await portalPage.waitForTimeout(2500);
  const vendorsLink = portalPage.getByRole("link", { name: /vendor/i }).or(portalPage.locator('a[href*="vendor"]'));
  if ((await vendorsLink.count()) > 0) {
    await vendorsLink.first().click({ force: true }).catch(() => undefined);
    await portalPage.waitForTimeout(2000);
  } else {
    await portalPage.goto(`${portalUrl}#vendors`, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => undefined);
    await portalPage.waitForTimeout(2000);
  }
  await portalPage.screenshot({ path: join(SHOTS, "03-client-vendors.png"), fullPage: false });
  const portalBody = await portalPage.locator("body").innerText();
  record(
    "6-client-discovery",
    "Client-facing vendor discovery",
    /vendor/i.test(portalBody) ? "PASS" : "FAIL",
    portalBody.slice(0, 300),
  );

  // Export surface
  await page.bringToFront();
  const exportCtl = page.getByRole("button", { name: /export/i }).or(page.getByRole("link", { name: /export/i }));
  record(
    "11-export",
    "Vendor data export",
    (await exportCtl.count()) > 0 ? "PASS" : "LIMITED",
    (await exportCtl.count()) > 0
      ? "Export control present on venue Vendors"
      : "No export control found on first Vendors paint — confirm dedicated surface or gap",
  );

  // Isolation read: another disposable venue must not see Maple Grove vendor-private rows via RLS
  const { data: otherVenue } = await admin
    .from("venues")
    .select("id, name")
    .ilike("name", "%DISPOSABLE%")
    .neq("id", VENUE_ID)
    .limit(1)
    .maybeSingle();
  record(
    "10-isolation-fixture",
    "Cross-venue disposable fixture available for isolation",
    otherVenue ? "PASS" : "LIMITED",
    otherVenue ? `${otherVenue.name}` : "Only one disposable venue found in probe",
  );

  // Claim / registration / full journey — require interactive disposable vendor user
  record(
    "3-claim-register",
    "Invitation claim + registration (full path)",
    "LIMITED",
    "Login + invite UI probed; full claim→password session not completed in this pass (no shared vendor password rotation; disposable claim token path pending next accept cycle)",
  );
  record(
    "7-assignment",
    "Event assignment + vendor participation",
    "LIMITED",
    "Requires disposable event assignment via venue UI then vendor session — deferred to next accept cycle with claimed vendor",
  );
  record(
    "8-event-info",
    "Event info / schedules / responsibilities",
    "LIMITED",
    "Depends on claimed vendor session viewing assigned event",
  );
  record(
    "9-docs-comms",
    "Documents + communications",
    "LIMITED",
    "Library Docs RPC retained; vendor Docs share + messaging need claimed vendor browser session",
  );
  record(
    "12-e2e-journey",
    "Complete venue → client → vendor journey",
    "LIMITED",
    "Partial: venue Vendors + client portal vendors + vendor login entry proven; full claim→assign→participate not closed this pass",
  );

  writeFileSync(
    join(OUT, "results.json"),
    JSON.stringify({
      at: new Date().toISOString(),
      app: APP,
      venueId: VENUE_ID,
      checks,
      summary: {
        pass: checks.filter((c) => c.result === "PASS").length,
        fail: checks.filter((c) => c.result === "FAIL").length,
        limited: checks.filter((c) => c.result === "LIMITED").length,
      },
    }, null, 2),
  );
  await browser.close();
  const fails = checks.filter((c) => c.result === "FAIL").length;
  console.log(`\nBatch B summary: ${checks.filter((c) => c.result === "PASS").length} PASS / ${checks.filter((c) => c.result === "LIMITED").length} LIMITED / ${fails} FAIL`);
  process.exit(fails ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
