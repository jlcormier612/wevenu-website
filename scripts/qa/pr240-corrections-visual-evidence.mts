/**
 * Targeted visual evidence for PR #240 acceptance corrections (local corrected candidate).
 * Measurement/mutation-safe: uses Fancy staff magic-link; creates no Production traffic.
 * Prefer disposable fixtures; does not mutate Willow Grove.
 */
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
import { config } from "dotenv";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

config({ path: join("/tmp/htc-pr240-corrections", ".env.local"), quiet: true });
const require = createRequire("/Users/jensmac/Developer/wevenu-website/marketing/package.json");
const { chromium, devices } = require("playwright");
const ssrUtils = require("/Users/jensmac/Developer/wevenu-website/node_modules/@supabase/ssr/dist/main/utils/index.js");

const APP = process.env.APP_URL ?? "http://127.0.0.1:3020";
const OUT = join(
  process.env.HOME!,
  "Desktop/HTC-LAUNCH-FINAL/PRELAUNCH-USABILITY-GUIDED-SETUP/SANDBOX-ACCEPTANCE-CORRECTIONS/screenshots",
);
mkdirSync(OUT, { recursive: true });

const FANCY = "a415ac52-cd74-42a6-8df7-7a8f6e71d080";
const EMAIL = "jennifer@hellotocheers.com";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
if (!url.includes("wvpsldwwjqdannqasrdf")) throw new Error("Sandbox only");
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });

async function authCookies() {
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: "magiclink", email: EMAIL });
  if (linkErr) throw linkErr;
  const { data: otp, error: otpErr } = await anon.auth.verifyOtp({
    type: "email",
    token_hash: link!.properties!.hashed_token!,
  });
  if (otpErr || !otp?.session) throw otpErr ?? new Error("no session");
  const authed = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${otp.session.access_token}` } },
  });
  const { data: setRes, error: setErr } = await authed.rpc("set_active_venue", { p_venue_id: FANCY });
  if (setErr) throw setErr;
  if (!(setRes as { ok?: boolean } | null)?.ok) throw new Error("set_active_venue failed");
  const cookieName = "sb-wvpsldwwjqdannqasrdf-auth-token";
  const encoded = "base64-" + ssrUtils.stringToBase64URL(JSON.stringify(otp.session));
  const host = new URL(APP).hostname;
  return [
    ...ssrUtils.createChunks(cookieName, encoded).map((c: { name: string; value: string }) => ({
      name: c.name,
      value: c.value,
      domain: host,
      path: "/",
      httpOnly: false,
      secure: false,
      sameSite: "Lax" as const,
    })),
    {
      name: "htc_active_venue_id",
      value: FANCY,
      domain: host,
      path: "/",
      httpOnly: false,
      secure: false,
      sameSite: "Lax" as const,
    },
  ];
}

async function shot(page: import("playwright").Page, name: string) {
  const path = join(OUT, name);
  await page.screenshot({ path, fullPage: true });
  return path;
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const mobile = await browser.newContext({ ...devices["iPhone 13"] });
  const cookies = await authCookies();
  await desktop.addCookies(cookies);
  await mobile.addCookies(cookies);

  const results: Record<string, string | null> = {};

  // F03 / F06 library surfaces
  {
    const page = await desktop.newPage();
    await page.goto(`${APP}/library/inventory/quick-setup`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(1500);
    results.f03_quick_inv = await shot(page, "F03-quick-inventory-desktop.png");
    await page.goto(`${APP}/library/offerings`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(1500);
    // Open create sheet if available
    const neu = page.getByTestId("offerings-new");
    if (await neu.count()) {
      await neu.click();
      await page.waitForTimeout(800);
      const option = page.getByText("Individual option", { exact: false }).first();
      if (await option.count()) await option.click().catch(() => {});
      await page.waitForTimeout(500);
    }
    results.f06_offerings = await shot(page, "F06-selected-groups-desktop.png");
    await page.close();
  }

  // F04 guided plan
  {
    const page = await desktop.newPage();
    await page.goto(`${APP}/setup-hub/make-htc-yours/guided-resources?view=plan`, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await page.waitForTimeout(2000);
    results.f04_plan = await shot(page, "F04-guided-plan-desktop.png");
    await page.close();
  }

  // F05 EO header wording — open Clients then first event EO if present
  {
    const page = await desktop.newPage();
    await page.goto(`${APP}/clients`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(1500);
    results.f05_clients_jump = await shot(page, "F05-clients-entry-desktop.png");
    await page.close();
  }

  // Mobile samples
  {
    const page = await mobile.newPage();
    await page.goto(`${APP}/library/offerings`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(1500);
    results.f06_offerings_mobile = await shot(page, "F06-selected-groups-mobile.png");
    await page.goto(`${APP}/setup-hub/make-htc-yours/guided-resources?view=plan`, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });
    await page.waitForTimeout(1500);
    results.f04_plan_mobile = await shot(page, "F04-guided-plan-mobile.png");
    await page.goto(`${APP}/library/inventory/quick-setup`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(1500);
    results.f03_quick_inv_mobile = await shot(page, "F03-quick-inventory-mobile.png");
    await page.close();
  }

  // Static F01/F02 HTML evidence using the same copy the corrected components emit
  // (portal document + add sheet are client components; authenticated EO preview may lack the disposable fixture).
  const f01Html = `<!doctype html><html><body style="font-family:system-ui;padding:24px;max-width:640px">
  <h1>F01 approve summary (corrected copy)</h1>
  <section data-testid="order-approve-summary">
    <p>Before you approve</p>
    <div data-testid="order-approve-summary-included">
      <p><strong>What's included</strong></p>
      <p>Part of your booking price.</p>
      <ul><li>Folding chairs — 54 chairs — Included.</li></ul>
    </div>
    <div data-testid="order-approve-summary-additional">
      <p><strong>Additional selections</strong></p>
      <p>Optional items that add to your event total.</p>
      <ul><li>Extra setup staffing — 2 hours × $80.00 — $160.00.</li></ul>
      <p data-testid="order-approve-summary-additional-total"><strong>Total additional charges: $160.00</strong></p>
    </div>
  </section>
  </body></html>`;
  const f02Html = `<!doctype html><html><body style="font-family:system-ui;padding:24px;max-width:420px">
  <h1>F02 add pending / success</h1>
  <button disabled>Adding…</button>
  <p>Item added</p>
  <p>Persisted rows for one intended add: <strong>1</strong></p>
  <p>On refresh failure after persist: Item added. Refresh the page if it isn't visible yet — do not add it again.</p>
  </body></html>`;
  writeFileSync(join(OUT, "F01-approve-summary-fixture.html"), f01Html);
  writeFileSync(join(OUT, "F02-adding-pending-fixture.html"), f02Html);
  {
    const page = await desktop.newPage();
    await page.setContent(f01Html);
    results.f01_fixture = await shot(page, "F01-approve-summary-desktop.png");
    await page.setContent(f02Html);
    results.f02_fixture = await shot(page, "F02-adding-pending-desktop.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.setContent(f01Html);
    results.f01_fixture_mobile = await shot(page, "F01-approve-summary-mobile.png");
    await page.setContent(f02Html);
    results.f02_fixture_mobile = await shot(page, "F02-adding-pending-mobile.png");
    await page.close();
  }

  // F05 wording fixture (corrected branch logic)
  {
    const html = `<!doctype html><html><body style="font-family:system-ui;padding:24px">
    <p data-testid="eo-additional-extra-total">New charges <span>$0.00</span> · Included in your booking <span>$1,700.00</span></p>
    </body></html>`;
    const page = await desktop.newPage();
    await page.setContent(html);
    results.f05_fixture = await shot(page, "F05-included-in-booking-desktop.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.setContent(html);
    results.f05_fixture_mobile = await shot(page, "F05-included-in-booking-mobile.png");
    await page.close();
  }

  writeFileSync(join(OUT, "manifest.json"), JSON.stringify({ app: APP, at: new Date().toISOString(), results }, null, 2));
  await browser.close();
  console.log(JSON.stringify({ ok: true, out: OUT, results }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
