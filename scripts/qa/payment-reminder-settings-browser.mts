/**
 * Jen's Fancy Venue Automatic Reminders screenshots on the local corrected candidate.
 * Intercepts Send Now so the unscoped live processor cannot touch Willow Grove.
 */
import { createClient } from "@supabase/supabase-js";
import { createRequire } from "node:module";
import { config } from "dotenv";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

config({ path: "/Users/jensmac/Developer/wevenu-website/.env.local", quiet: true });
config({ path: ".env.local", quiet: true });

const require = createRequire("/Users/jensmac/Developer/wevenu-website/marketing/package.json");
const { chromium } = require("playwright");
const ssrUtils = require("/Users/jensmac/Developer/wevenu-website/node_modules/@supabase/ssr/dist/main/utils/index.js");

const APP = process.env.APP_URL ?? "http://127.0.0.1:3000";
const OUT = join(process.env.HOME!, "Desktop/HTC-PAYMENT-REMINDERS");
const REPO_OUT = "docs/qa/payment-reminder-processor";
mkdirSync(OUT, { recursive: true });
mkdirSync(REPO_OUT, { recursive: true });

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

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies(await authCookies());
  const page = await context.newPage();
  const results: Record<string, unknown> = { venue: "Jen's Fancy Venue", shots: {} };

  async function openReminders() {
    await page.goto(`${APP}/settings/communications`, { waitUntil: "domcontentloaded", timeout: 90000 });
    await page.getByText("Automatic reminders", { exact: true }).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(800);
  }

  await openReminders();
  const statsPath = join(OUT, "fancy-automatic-reminders-stats.png");
  await page.screenshot({ path: statsPath, fullPage: false });
  (results.shots as Record<string, string>).stats = statsPath;

  async function interceptProcess(body: object) {
    await page.unroute("**/api/notifications/process").catch(() => {});
    await page.route("**/api/notifications/process", async (route: { request: () => { method: () => string }; fulfill: (r: object) => Promise<void>; continue: () => Promise<void> }) => {
      if (route.request().method() !== "POST") return route.continue();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    });
  }

  await interceptProcess({ processed: 2, sent: 0, failed: 0, skipped: 2, deferred: 0, errors: [] });
  await page.getByRole("button", { name: "Send Now" }).click();
  await page.getByText("Checked due reminders").waitFor({ timeout: 8000 });
  const skippedPath = join(OUT, "fancy-send-now-skipped.png");
  await page.screenshot({ path: skippedPath, fullPage: false });
  (results.shots as Record<string, string>).skipped = skippedPath;

  await interceptProcess({ processed: 0, sent: 0, failed: 0, skipped: 0, deferred: 0, errors: [] });
  await openReminders();
  await page.getByRole("button", { name: "Send Now" }).click();
  await page.getByText("Nothing was due to send.").waitFor({ timeout: 8000 });
  const emptyPath = join(OUT, "fancy-send-now-empty.png");
  await page.screenshot({ path: emptyPath, fullPage: false });
  (results.shots as Record<string, string>).empty = emptyPath;

  await interceptProcess({ processed: 1, sent: 1, failed: 0, skipped: 0, deferred: 0, errors: [] });
  await openReminders();
  await page.getByRole("button", { name: "Send Now" }).click();
  await page.getByText("1 reminder sent.").waitFor({ timeout: 8000 });
  const sentPath = join(OUT, "fancy-send-now-sent.png");
  await page.screenshot({ path: sentPath, fullPage: false });
  (results.shots as Record<string, string>).sent = sentPath;

  await interceptProcess({ processed: 0, sent: 0, failed: 0, skipped: 0, deferred: 2, errors: [] });
  await openReminders();
  await page.getByRole("button", { name: "Send Now" }).click();
  await page.getByText("waiting to retry").waitFor({ timeout: 8000 });
  const deferredPath = join(OUT, "fancy-send-now-deferred.png");
  await page.screenshot({ path: deferredPath, fullPage: false });
  (results.shots as Record<string, string>).deferred = deferredPath;

  const venueChip = await page.locator("body").innerText();
  results.venueVisible = venueChip.includes("Jen's Fancy Venue");
  results.willowAbsent = !venueChip.includes("Willow Grove");
  writeFileSync(join(OUT, "settings-browser.json"), JSON.stringify(results, null, 2));
  writeFileSync(`${REPO_OUT}/settings-browser.json`, JSON.stringify(results, null, 2));
  await browser.close();
  console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
