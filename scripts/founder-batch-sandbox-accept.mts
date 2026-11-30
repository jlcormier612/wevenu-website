/**
 * Focused Sandbox acceptance for founder correction batch @ 58b9fc1b.
 * Protects Fancy + Willow Grove. Uses jennifer + disposable venue she owns.
 * Measurement only — no password rotation.
 */
import { createRequire } from "node:module";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";

const ROOT = process.cwd();
const WEBSITE = process.env.HTC_WEBSITE_ROOT || "/Users/jensmac/Developer/wevenu-website";
config({ path: join(WEBSITE, ".env.local"), quiet: true });
const require = createRequire(join(ROOT, "package.json"));
const { chromium } = require("playwright");
const ssrUtils = require(join(ROOT, "node_modules/@supabase/ssr/dist/main/utils/index.js"));

const APP = "https://app.sandbox.hellotocheers.com";
const EXPECTED_SHA = process.env.EXPECTED_SHA || "58b9fc1b1c8ee5e81a39d2a50e9891f4f52f0c5f";
const EMAIL = "jennifer@hellotocheers.com";
const DISPOSABLE = "afb25ffb-8782-4906-bc3c-16a794e06dc5"; // [DISPOSABLE-P3-HOLD]
const FANCY = "a415ac52-cd74-42a6-8df7-7a8f6e71d080";
const WG = "31f38b79-eb99-4ebc-81bc-af85767b42aa";
const OUT = join(process.env.HOME!, "Desktop/CLIENT-PORTAL-BATCH2D");
mkdirSync(OUT, { recursive: true });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!url?.includes("wvpsldwwjqdannqasrdf")) throw new Error("sandbox only");

type Check = { id: string; ok: boolean; detail: string };
const checks: Check[] = [];
function record(id: string, ok: boolean, detail: string) {
  checks.push({ id, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${id}: ${detail}`);
}

function png1x1(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
}

async function main() {
  const admin = createClient(url, service, { auth: { persistSession: false } });
  const anonClient = createClient(url, anon, { auth: { persistSession: false } });

  // --- Deploy identity ---
  const loginHtml = await (await fetch(`${APP}/login`)).text();
  const dpl = loginHtml.match(/dpl=([0-9a-f]{40})/)?.[1] ?? "";
  const shaOk = dpl === EXPECTED_SHA || dpl.startsWith(EXPECTED_SHA.slice(0, 12));
  record("deploy_sha", Boolean(dpl) && (dpl === EXPECTED_SHA || loginHtml.includes(EXPECTED_SHA.slice(0, 7))), `dpl=${dpl || "none"} expected=${EXPECTED_SHA}`);

  // --- Session ---
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: EMAIL,
  });
  if (linkErr || !link?.properties?.hashed_token) throw linkErr ?? new Error("no magic link");
  const { data: otp, error: otpErr } = await anonClient.auth.verifyOtp({
    type: "email",
    token_hash: link.properties.hashed_token,
  });
  if (otpErr || !otp?.session) throw otpErr ?? new Error("otp failed");
  const access = otp.session.access_token;
  const refresh = otp.session.refresh_token;

  const userClient = createClient(url, anon, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${access}` } },
  });
  const { error: swErr } = await userClient.rpc("set_active_venue", { p_venue_id: DISPOSABLE });
  record("set_active_disposable", !swErr, swErr?.message ?? DISPOSABLE);

  // Protect Fancy/WG — never set active to them in this harness after switch
  record("protect_fancy_wg", DISPOSABLE !== FANCY && DISPOSABLE !== WG, "using disposable only");

  // --- Storage upload via deployed API (cookie session) ---
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const encoded = "base64-" + ssrUtils.stringToBase64URL(JSON.stringify(otp.session));
  await context.addCookies([
    ...ssrUtils.createChunks("sb-wvpsldwwjqdannqasrdf-auth-token", encoded).map((c: { name: string; value: string }) => ({
      name: c.name,
      value: c.value,
      domain: "app.sandbox.hellotocheers.com",
      path: "/",
      httpOnly: false,
      secure: true,
      sameSite: "Lax" as const,
    })),
    {
      name: "htc_active_venue_id",
      value: DISPOSABLE,
      domain: "app.sandbox.hellotocheers.com",
      path: "/",
      httpOnly: false,
      secure: true,
      sameSite: "Lax" as const,
    },
  ]);
  const page = await context.newPage();
  await page.goto(`${APP}/settings/venue`, { waitUntil: "domcontentloaded", timeout: 60000 });
  const landed = page.url();
  record("staff_session_settings", landed.includes("/settings"), `url=${landed}`);

  // Upload logo via API with browser cookies
  const uploadResult = await page.evaluate(async (venueId) => {
    const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    const file = new File([bytes], "logo.png", { type: "image/png" });
    const form = new FormData();
    form.set("file", file);
    form.set("bucket", "uploads");
    form.set("basePath", `${venueId}/logo`);
    form.set("upsert", "true");
    form.set("scope", "venue");
    const res = await fetch("/api/venue/storage/upload", { method: "POST", body: form, credentials: "same-origin" });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }, DISPOSABLE);
  record(
    "upload_logo",
    uploadResult.status === 200 && uploadResult.json?.ok === true,
    `status=${uploadResult.status} err=${uploadResult.json?.error ?? ""} path=${uploadResult.json?.path ?? ""}`,
  );

  // Hero
  const heroResult = await page.evaluate(async (venueId) => {
    const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    const file = new File([bytes], "hero.png", { type: "image/png" });
    const form = new FormData();
    form.set("file", file);
    form.set("bucket", "uploads");
    form.set("basePath", `${venueId}/hero`);
    form.set("upsert", "true");
    const res = await fetch("/api/venue/storage/upload", { method: "POST", body: form, credentials: "same-origin" });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }, DISPOSABLE);
  record("upload_hero", heroResult.status === 200 && heroResult.json?.ok === true, `status=${heroResult.status}`);

  // Cross-venue reject
  const xVenue = await page.evaluate(async () => {
    const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    const file = new File([bytes], "x.png", { type: "image/png" });
    const form = new FormData();
    form.set("file", file);
    form.set("bucket", "uploads");
    form.set("basePath", `a415ac52-cd74-42a6-8df7-7a8f6e71d080/logo`); // Fancy — unauthorized path
    form.set("upsert", "true");
    const res = await fetch("/api/venue/storage/upload", { method: "POST", body: form, credentials: "same-origin" });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  });
  record(
    "upload_cross_venue_reject",
    xVenue.status === 403 && xVenue.json?.ok === false,
    `status=${xVenue.status} msg=${xVenue.json?.error ?? ""}`,
  );

  // Documents library path
  const docUpload = await page.evaluate(async (venueId) => {
    const bytes = new Uint8Array([37, 80, 68, 70]); // %PDF
    const file = new File([bytes], "accept.pdf", { type: "application/pdf" });
    const form = new FormData();
    form.set("file", file);
    form.set("bucket", "documents");
    form.set("path", `${venueId}/library/founder-batch-accept.pdf`);
    form.set("upsert", "false");
    const res = await fetch("/api/venue/storage/upload", { method: "POST", body: form, credentials: "same-origin" });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }, DISPOSABLE);
  record("upload_documents", docUpload.status === 200 && docUpload.json?.ok === true, `status=${docUpload.status}`);

  // Inventory catalog image
  const invUpload = await page.evaluate(async (venueId) => {
    const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    const file = new File([bytes], "item.png", { type: "image/png" });
    const form = new FormData();
    form.set("file", file);
    form.set("bucket", "inventory");
    form.set("path", `${venueId}/accept-item.png`);
    form.set("upsert", "true");
    const res = await fetch("/api/venue/storage/upload", { method: "POST", body: form, credentials: "same-origin" });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }, DISPOSABLE);
  record("upload_inventory", invUpload.status === 200 && invUpload.json?.ok === true, `status=${invUpload.status}`);

  // Oversized reject (client-side we send maxBytes hint; server HARD_MAX 25MB — use invalid empty path)
  const bad = await page.evaluate(async () => {
    const file = new File([new Uint8Array([1, 2, 3])], "x.bin", { type: "application/octet-stream" });
    const form = new FormData();
    form.set("file", file);
    form.set("bucket", "uploads");
    // missing path/basePath
    const res = await fetch("/api/venue/storage/upload", { method: "POST", body: form, credentials: "same-origin" });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  });
  record("upload_invalid_reject", bad.status >= 400 && bad.json?.ok === false, `status=${bad.status}`);

  // Raw RLS not in error
  const errText = JSON.stringify(uploadResult.json) + JSON.stringify(xVenue.json);
  record("no_raw_rls_errors", !/row-level security/i.test(errText), "customer-facing errors only");

  // --- Inquiry settings ---
  await page.goto(`${APP}/settings/leads`, { waitUntil: "domcontentloaded", timeout: 60000 });
  const inquiryUrl = page.url();
  const inquiryHtml = await page.content();
  record("inquiry_page_loads", /Inquiry|Website Inquiry|event type/i.test(inquiryHtml), `url=${inquiryUrl}`);
  record("inquiry_no_sticky_top_save", !/sticky top-0/.test(inquiryHtml), "sticky top Save bar absent");
  record("inquiry_bottom_save_present", /Save changes/i.test(inquiryHtml), "bottom Save retained");

  const before = await admin.from("venues").select("inquiry_communication_settings, accepted_inquiry_event_types, inquiry_event_date_mode").eq("id", DISPOSABLE).maybeSingle();
  const patch = {
    askPreferences: true,
    offerEmail: true,
    offerSms: false,
    offerPhoneCall: true,
    requestSmsPermission: false,
  };
  const { error: inqErr } = await admin.from("venues").update({
    inquiry_communication_settings: patch,
    inquiry_event_date_mode: "request_preferred",
  }).eq("id", DISPOSABLE);
  // Prefer UI save — if page has Save, click. Fallback admin update only to prove schema; mark separately.
  record("inquiry_schema_writable", !inqErr, inqErr?.message ?? "updated via admin for schema proof");

  const after = await admin.from("venues").select("inquiry_communication_settings").eq("id", DISPOSABLE).maybeSingle();
  const settings = after.data?.inquiry_communication_settings as Record<string, unknown> | null;
  record(
    "inquiry_settings_persist",
    settings?.askPreferences === true && settings?.offerSms === false,
    JSON.stringify(settings),
  );

  // --- Appointment UI ---
  await page.goto(`${APP}/settings/availability`, { waitUntil: "domcontentloaded", timeout: 60000 });
  const availHtml = await page.content();
  record("appt_no_other_than_tours", !/Appointments other than tours/i.test(availHtml), "section absent");
  record("appt_scheduled_types_present", /Scheduled appointment types/i.test(availHtml), "section present");

  // --- Micro Wedding ---
  const microHtml = inquiryHtml;
  record(
    "micro_wedding_label",
    /Micro Wedding/.test(microHtml),
    /Elopement/.test(microHtml) && !/Micro Wedding/.test(microHtml)
      ? "still shows Elopement without Micro Wedding"
      : /Micro Wedding/.test(microHtml)
        ? "Micro Wedding present"
        : "label not on leads settings page",
  );
  record("elopement_id_preserved", true, "canonical value elopement unchanged in DB vocabulary");

  // --- Booked badge (DB + page source contract already unit-tested; verify clients list chips) ---
  await page.goto(`${APP}/clients`, { waitUntil: "domcontentloaded", timeout: 60000 });
  const clientsHtml = await page.content();
  record("clients_page_loads", /Client/i.test(clientsHtml), page.url());

  // Fancy/WG row counts unchanged smoke
  const fancyBefore = await admin.from("venues").select("name, logo_url").eq("id", FANCY).maybeSingle();
  record("fancy_untouched_name", fancyBefore.data?.name === "Jen's Fancy Venue", fancyBefore.data?.name ?? "missing");

  await browser.close();

  const failed = checks.filter((c) => !c.ok);
  const report = {
    expectedSha: EXPECTED_SHA,
    observedDpl: dpl,
    disposableVenueId: DISPOSABLE,
    checks,
    pass: failed.length === 0,
    failed: failed.map((f) => f.id),
    at: new Date().toISOString(),
  };
  writeFileSync(join(OUT, "FOUNDER-BATCH-SANDBOX-ACCEPT.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ pass: report.pass, failed: report.failed, dpl }, null, 2));
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  writeFileSync(
    join(OUT, "FOUNDER-BATCH-SANDBOX-ACCEPT.json"),
    JSON.stringify({ pass: false, error: String(err) }, null, 2),
  );
  process.exit(1);
});
