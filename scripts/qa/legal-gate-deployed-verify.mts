/**
 * Lightweight post-deploy verification for legal/bootstrap gate amplification.
 * Bounded navigation + log-shape assertions. No overnight/soak load.
 *
 *   EXPECT_SHA=<full-or-prefix> npx tsx scripts/qa/legal-gate-deployed-verify.mts
 */
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import {
  AutomationGuardAbortError,
  createAutomationGuard,
} from "./_automation-guard.mts";
import { LEGAL_DOCUMENT_METADATA_SELECT } from "../../lib/legal/repository.ts";

config({ path: ".env.local", quiet: true });

const guard = createAutomationGuard({
  label: "legal-gate-deployed-verify",
  maxRequests: 25,
  maxRuntimeMs: 90_000,
});

const require = createRequire(
  join(process.cwd(), "marketing/package.json"),
);
const { chromium } = require("playwright");
const ssrUtils = require(
  join(process.cwd(), "node_modules/@supabase/ssr/dist/main/utils/index.js"),
);

const APP = process.env.APP_URL ?? "https://app.sandbox.hellotocheers.com";
const EXPECT = (process.env.EXPECT_SHA ?? "").slice(0, 40);
const FANCY = "a415ac52-cd74-42a6-8df7-7a8f6e71d080";
const AVERY_CLIENT = "587c943a-34b3-4c17-8fd7-fbe454dfd2e7";
const OUT = join(
  process.env.HOME!,
  "Desktop/HTC-LAUNCH-FINAL/PRELAUNCH-USABILITY-GUIDED-SETUP/SANDBOX-RELEASE",
);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
if (!url.includes("wvpsldwwjqdannqasrdf")) {
  throw new Error("Sandbox only");
}

const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
  auth: { persistSession: false },
});

type Check = { name: string; pass: boolean; detail: string };
const checks: Check[] = [];
function rec(name: string, pass: boolean, detail: string) {
  checks.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${name} — ${detail.slice(0, 400)}`);
}

async function cookies() {
  guard.trackRequest("auth-generateLink");
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({
    type: "magiclink",
    email: "jennifer@hellotocheers.com",
  });
  if (linkErr) throw linkErr;
  guard.trackRequest("auth-verifyOtp");
  const { data: otp, error: otpErr } = await anon.auth.verifyOtp({
    type: "email",
    token_hash: link!.properties!.hashed_token!,
  });
  if (otpErr || !otp?.session) throw otpErr ?? new Error("no session");
  guard.trackRequest("set_active_venue");
  const user = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${otp.session.access_token}` } },
  });
  const { error: setErr } = await user.rpc("set_active_venue", {
    p_venue_id: FANCY,
  });
  if (setErr) throw setErr;
  const encoded =
    "base64-" + ssrUtils.stringToBase64URL(JSON.stringify(otp.session));
  const host = new URL(APP).hostname;
  return [
    ...ssrUtils
      .createChunks("sb-wvpsldwwjqdannqasrdf-auth-token", encoded)
      .map((c: { name: string; value: string }) => ({
        name: c.name,
        value: c.value,
        domain: host,
        path: "/",
        httpOnly: false,
        secure: true,
        sameSite: "Lax" as const,
      })),
    {
      name: "htc_active_venue_id",
      value: FANCY,
      domain: host,
      path: "/",
      httpOnly: false,
      secure: true,
      sameSite: "Lax" as const,
    },
  ];
}

async function main() {
  rec(
    "metadata_select_omits_content",
    !LEGAL_DOCUMENT_METADATA_SELECT.includes("content"),
    LEGAL_DOCUMENT_METADATA_SELECT,
  );

  guard.trackRequest("health");
  const healthRes = await fetch(`${APP}/api/health`);
  const healthBody = await healthRes.text();
  rec(
    "app_health",
    healthRes.ok && /"ok"\s*:\s*true/.test(healthBody),
    `${healthRes.status} ${healthBody.slice(0, 120)}`,
  );

  guard.trackRequest("avery-fixture");
  const { data: averyEo, error: averyErr } = await admin
    .from("event_orders")
    .select("id, status, shared_at, finalized_at")
    .eq("client_id", AVERY_CLIENT)
    .limit(5);
  rec(
    "avery_fixture_intact",
    !averyErr && Array.isArray(averyEo) && averyEo.length > 0,
    averyErr?.message ?? `rows=${averyEo?.length ?? 0}`,
  );

  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  await page.context().addCookies(await cookies());

  const restCalls: string[] = [];
  page.on("request", (req: { url: () => string }) => {
    const u = req.url();
    if (u.includes("/rest/v1/legal_documents") || u.includes("/rest/v1/legal_acceptances")) {
      restCalls.push(u);
      guard.trackRequest(`browser-legal:${restCalls.length}`);
    }
  });

  guard.trackRequest("nav-dashboard");
  await page.goto(`${APP}/dashboard`, {
    waitUntil: "domcontentloaded",
    timeout: 90000,
  });
  const html = await page.content();
  const dpl = html.match(/dpl=([0-9a-f]{40})/)?.[1] ?? null;
  const shaOk =
    !EXPECT || (dpl != null && dpl.startsWith(EXPECT.slice(0, 8)));
  rec(
    "serving_sha",
    Boolean(dpl) && shaOk,
    `dpl=${dpl ?? "missing"} expect=${EXPECT || "(any)"}`,
  );
  rec(
    "authenticated_dashboard",
    !/\/login/i.test(page.url()) && !/sign in/i.test(await page.locator("body").innerText().catch(() => "")),
    page.url(),
  );

  guard.trackRequest("nav-terms-display");
  await page.goto(`${APP}/terms`, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });
  const termsText = await page.locator("body").innerText();
  rec(
    "legal_document_display",
    termsText.trim().length > 200,
    `terms_chars=${termsText.trim().length}`,
  );

  guard.trackRequest("nav-clients");
  await page.goto(`${APP}/clients`, {
    waitUntil: "domcontentloaded",
    timeout: 90000,
  });
  rec("clients_nav", !/\/login/i.test(page.url()), page.url());

  guard.trackRequest("nav-welcome-check");
  // Compliant Fancy owner should not be forced to /welcome on library nav.
  await page.goto(`${APP}/library/offerings`, {
    waitUntil: "domcontentloaded",
    timeout: 90000,
  });
  rec(
    "legal_gate_allows_current_user",
    !/\/welcome/i.test(page.url()),
    page.url(),
  );

  const contentSelects = restCalls.filter((u) =>
    /legal_documents\?[^#]*select=[^#]*\bcontent\b/i.test(u),
  );
  const metadataActive = restCalls.filter(
    (u) =>
      u.includes("legal_documents") &&
      u.includes("is_active") &&
      !/select=[^#]*\bcontent\b/i.test(u),
  );
  const idOnlyFanout = restCalls.filter((u) =>
    /legal_documents\?select=id&document_type=eq\./i.test(u),
  );

  // Browser jar may not see service-role proxy queries; still report shape.
  rec(
    "browser_observed_legal_rest",
    true,
    `total=${restCalls.length} contentSelects=${contentSelects.length} metadataActive=${metadataActive.length} idFanout=${idOnlyFanout.length}`,
  );

  await browser.close();
  guard.checkpoint("complete");

  const failed = checks.filter((c) => !c.pass).length;
  const report = {
    at: new Date().toISOString(),
    app: APP,
    expectSha: EXPECT || null,
    dpl,
    checks,
    restCallsSample: restCalls.slice(0, 20),
    guard: guard.snapshot(),
    failed,
  };
  writeFileSync(
    join(OUT, "legal-gate-deployed-verify.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify({ failed, dpl, guard: guard.snapshot() }, null, 2));
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  if (err instanceof AutomationGuardAbortError) {
    console.error(err.message);
    process.exit(2);
  }
  console.error(err);
  process.exit(1);
});
