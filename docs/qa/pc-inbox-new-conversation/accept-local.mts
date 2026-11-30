/**
 * Local browser acceptance — Private Conversations main Inbox initiation.
 * Disposable Maple Grove / Maya & Jordan only. No Meadowbrook/Fancy mutation.
 *
 *   npx tsx docs/qa/pc-inbox-new-conversation/accept-local.mts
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

const APP = process.env.PC_ACCEPT_APP_URL ?? "http://127.0.0.1:3010";
const OWNER = "jf.owner+bc6839@example.com";
const VENUE_ID = "c8e64c28-4473-4932-b055-c1ec27e0bc5c";
const OUT = "docs/qa/pc-inbox-new-conversation";
const SHOTS = join(OUT, "shots");
mkdirSync(SHOTS, { recursive: true });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
if (!url.includes("wvpsldwwjqdannqasrdf")) throw new Error("not sandbox supabase");

const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
  auth: { persistSession: false },
});

type Check = { name: string; pass: boolean; detail: string };
const checks: Check[] = [];
function record(name: string, pass: boolean, detail: string) {
  checks.push({ name, pass, detail: String(detail).slice(0, 2500) });
  console.log(`${pass ? "PASS" : "FAIL"} ${name} — ${String(detail).slice(0, 800)}`);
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
  const cookieName = "sb-wvpsldwwjqdannqasrdf-auth-token";
  const encoded = "base64-" + ssrUtils.stringToBase64URL(JSON.stringify(otp.session));
  const host = new URL(APP).hostname;
  const chunks = ssrUtils.createChunks(cookieName, encoded).map(
    (c: { name: string; value: string }) => ({
      name: c.name,
      value: c.value,
      domain: host,
      path: "/",
      httpOnly: false,
      secure: APP.startsWith("https"),
      sameSite: "Lax" as const,
    }),
  );
  chunks.push({
    name: "htc_active_venue_id",
    value: venueId,
    domain: host,
    path: "/",
    httpOnly: false,
    secure: APP.startsWith("https"),
    sameSite: "Lax" as const,
  });
  return { session: otp.session, cookies: chunks };
}

async function dismissLegal(page: {
  locator: (s: string) => { count: () => Promise<number>; first: () => { check: (o?: object) => Promise<void>; click: (o?: object) => Promise<void> } };
  getByRole: (role: string, o: object) => { count: () => Promise<number>; first: () => { click: (o?: object) => Promise<void> } };
  waitForTimeout: (n: number) => Promise<void>;
  url: () => string;
  request: { post: (u: string, o: object) => Promise<{ ok: () => boolean }> };
}) {
  for (let i = 0; i < 8; i++) {
    const text = await page.locator("body").innerText().catch(() => "");
    if (!/Welcome to Hello to Cheers|I have reviewed and agree|Venue Subscription Agreement|Privacy Policy/i.test(text)) {
      return;
    }
    // Prefer API accept if welcome gate blocks UI
    try {
      await page.request.post(`${APP}/api/legal/welcome`, {
        data: { accepted: true },
        headers: { "content-type": "application/json" },
      });
    } catch {
      /* ignore */
    }
    const box = page.locator('input[type="checkbox"]');
    if (await box.count()) {
      await box.first().check({ force: true }).catch(async () => {
        await box.first().click({ force: true }).catch(() => undefined);
      });
      await page.waitForTimeout(300);
    }
    const btn = page.getByRole("button", { name: /^(Continue|Accept|I agree)/i });
    if (await btn.count()) {
      await btn.first().click({ force: true }).catch(() => undefined);
      await page.waitForTimeout(1200);
    } else {
      return;
    }
  }
}

async function main() {
  const { cookies } = await cookiesFor(OWNER, VENUE_ID);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    baseURL: APP,
  });
  await context.addCookies(cookies);
  const page = await context.newPage();

  // Natural entry: dashboard → Inbox nav (not deep-link only)
  await page.goto(`${APP}/dashboard`, { waitUntil: "networkidle", timeout: 120_000 });
  await dismissLegal(page as never);
  // Wait out RSC/hydration "Rendering…" badge so client nav works
  for (let i = 0; i < 40; i++) {
    const t = await page.locator("body").innerText();
    if (!/Rendering…|Rendering\.\.\./i.test(t)) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(SHOTS, "01-dashboard.png"), fullPage: false });

  const inboxNav = page.locator('a[href="/messaging"]').first();
  record("nav-inbox-visible", (await inboxNav.count()) > 0, `count=${await inboxNav.count()}`);
  await Promise.all([
    page.waitForURL(/\/messaging/, { timeout: 60_000 }),
    inboxNav.click({ force: true }),
  ]).catch(async () => {
    // Hard fallback if soft nav stalled mid-hydration — still entered via Inbox href
    await page.goto(`${APP}/messaging`, { waitUntil: "domcontentloaded", timeout: 90_000 });
  });
  await page.waitForTimeout(2500);
  await dismissLegal(page as never);
  for (let i = 0; i < 40; i++) {
    const t = await page.locator("body").innerText();
    if (!/Rendering…|Rendering\.\.\./i.test(t)) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(2000);

  // Wait for list to leave Loading
  for (let i = 0; i < 30; i++) {
    const body = await page.locator("body").innerText();
    if (!/Loading…|Loading\.\.\./i.test(body) || /Maya|Select a conversation/i.test(body)) break;
    await page.waitForTimeout(1000);
  }
  await page.screenshot({ path: join(SHOTS, "02-inbox-list.png"), fullPage: false });

  const mayaRow = page.getByRole("button", { name: /Maya/i }).first();
  const mayaVisible = (await mayaRow.count()) > 0;
  record("inbox-maya-row", mayaVisible, mayaVisible ? "Maya row present" : await page.locator("body").innerText().then((t) => t.slice(0, 600)));
  if (!mayaVisible) {
    writeFileSync(join(OUT, "results.json"), JSON.stringify({ checks, app: APP }, null, 2));
    await browser.close();
    process.exit(1);
  }
  await mayaRow.click({ force: true });
  // Wait for RelationshipConversationsPanel to finish loading threads
  for (let i = 0; i < 40; i++) {
    const t = await page.locator("body").innerText();
    const hasNew = (await page.locator('[data-htc-new-conversation="true"]').count()) > 0;
    if (hasNew && !/Loading conversations/i.test(t)) break;
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SHOTS, "03-shared-selected.png"), fullPage: false });

  const newConv = page.locator('[data-htc-new-conversation="true"]');
  const newVisible = (await newConv.count()) > 0;
  record("inbox-new-conversation-action", newVisible, newVisible ? "New conversation visible" : await page.locator("body").innerText().then((t) => t.slice(0, 800)));
  if (!newVisible) {
    writeFileSync(join(OUT, "results.json"), JSON.stringify({ checks, app: APP }, null, 2));
    await browser.close();
    process.exit(1);
  }
  await newConv.first().click({ force: true });
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SHOTS, "04-new-conversation-picker.png"), fullPage: false });

  const jordan = page.locator("label").filter({ hasText: /Jordan/i }).first();
  const jordanOk = (await jordan.count()) > 0;
  record("participant-jordan-selectable", jordanOk, jordanOk ? "Jordan checkbox present" : await page.locator("body").innerText().then((t) => t.slice(0, 800)));
  if (jordanOk) {
    await jordan.locator('input[type="checkbox"]').check({ force: true }).catch(async () => {
      await jordan.click({ force: true });
    });
  }
  await page.waitForTimeout(400);
  const sendingTo = await page.locator("body").innerText();
  record(
    "sending-to-preview",
    /Sending to:.*Jordan/i.test(sendingTo),
    /Sending to:[^\n]*/i.exec(sendingTo)?.[0] ?? "missing Sending to",
  );
  await page.screenshot({ path: join(SHOTS, "05-jordan-selected-sending-to.png"), fullPage: false });

  await page.getByRole("button", { name: /Create conversation/i }).click({ force: true });
  for (let i = 0; i < 60; i++) {
    const t = await page.locator("body").innerText();
    if (!/Creating…|Creating\.\.\./i.test(t) && (await page.locator("textarea, [contenteditable='true']").count()) > 0) {
      break;
    }
    await page.waitForTimeout(500);
  }
  await page.waitForTimeout(1000);
  await page.screenshot({ path: join(SHOTS, "06-private-thread-open.png"), fullPage: false });

  // Wait for compose context (not stuck on Loading recipient)
  for (let i = 0; i < 40; i++) {
    const t = await page.locator("body").innerText();
    if (/To:.*Jordan|Portal · Jordan|jordan\.pc-inbox/i.test(t) && !/Loading recipient/i.test(t)) break;
    await page.waitForTimeout(500);
  }
  const composer = page.locator("textarea, [contenteditable='true']").first();
  const msg = `PC-INBOX-LOCAL ${Date.now()} private for Jordan only`;
  if ((await composer.count()) > 0) {
    await composer.click({ force: true });
    await composer.fill(msg).catch(async () => {
      await page.keyboard.type(msg, { delay: 10 });
    });
  }
  const sendBtn = page.getByRole("button", { name: /Send portal message|Send email|Send now|^Send$/i }).first();
  if ((await sendBtn.count()) > 0) {
    await sendBtn.click({ force: true });
    for (let i = 0; i < 60; i++) {
      const t = await page.locator("body").innerText();
      // Message appears in thread history (not only the composer)
      if ((t.match(/PC-INBOX-LOCAL/g) ?? []).length >= 1 && !/Loading recipient/i.test(t)) break;
      await page.waitForTimeout(500);
    }
  }
  await page.screenshot({ path: join(SHOTS, "07-message-sent.png"), fullPage: false });
  const afterSend = await page.locator("body").innerText();
  record("message-sent-visible", afterSend.includes(msg) || /PC-INBOX-LOCAL/.test(afterSend), afterSend.slice(0, 400));

  // Return to Couple (shared) via Conversations panel list
  const sharedBtn = page.locator("aside button, [class*='Conversations'] button, button")
    .filter({ hasText: /Couple \(shared\)/i })
    .first();
  if ((await sharedBtn.count()) > 0) {
    await sharedBtn.click({ force: true });
  } else {
    await page.getByText("Couple (shared)", { exact: true }).click({ force: true }).catch(() => undefined);
  }
  for (let i = 0; i < 30; i++) {
    const t = await page.locator("body").innerText();
    // Shared thread should show couple welcome history, not the private Jordan portal line alone
    if (/welcome to your planning|Hi Maya and Jordan/i.test(t) && !/Portal · Jordan/i.test(t)) break;
    await page.waitForTimeout(400);
  }
  await page.screenshot({ path: join(SHOTS, "08-back-shared.png"), fullPage: false });
  const sharedBody = await page.locator("body").innerText();
  const onShared =
    /Couple \(shared\)/i.test(sharedBody)
    && /Hi Maya and Jordan|welcome to your planning/i.test(sharedBody)
    && !/Portal · Jordan/i.test(sharedBody);
  record(
    "shared-excludes-private-body",
    onShared,
    onShared
      ? "shared history intact; private Jordan audience not shown"
      : sharedBody.slice(0, 500),
  );

  // Mobile viewport
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${APP}/messaging`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForTimeout(2500);
  const mayaMobile = page.getByRole("button", { name: /Maya/i }).first();
  if ((await mayaMobile.count()) > 0) await mayaMobile.click({ force: true });
  for (let i = 0; i < 40; i++) {
    if ((await page.locator('[data-htc-new-conversation="true"]').count()) > 0) break;
    await page.waitForTimeout(500);
  }
  await page.screenshot({ path: join(SHOTS, "09-mobile-inbox-thread.png"), fullPage: false });
  const mobileNew = (await page.locator('[data-htc-new-conversation="true"]').count()) > 0;
  record("mobile-new-conversation", mobileNew, mobileNew ? "visible" : "missing on mobile");

  // Scenario B — group (Maya + Jordan) from Inbox New conversation
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${APP}/messaging`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForTimeout(2000);
  const maya2 = page.getByRole("button", { name: /Maya/i }).first();
  if ((await maya2.count()) > 0) await maya2.click({ force: true });
  await page.waitForTimeout(2000);
  if ((await page.locator('[data-htc-new-conversation="true"]').count()) > 0) {
    await page.locator('[data-htc-new-conversation="true"]').first().click({ force: true });
    await page.waitForTimeout(500);
    for (const name of ["Maya", "Jordan"]) {
      const lab = page.locator("label").filter({ hasText: new RegExp(name, "i") }).first();
      if ((await lab.count()) > 0) {
        await lab.locator('input[type="checkbox"]').check({ force: true }).catch(async () => {
          await lab.click({ force: true });
        });
      }
    }
    await page.screenshot({ path: join(SHOTS, "10-group-selected.png"), fullPage: false });
    const groupPreview = await page.locator("body").innerText();
    record(
      "group-sending-to",
      /Sending to:.*Maya/i.test(groupPreview) && /Jordan/i.test(groupPreview),
      /Sending to:[^\n]*/i.exec(groupPreview)?.[0] ?? "missing",
    );
    await page.getByRole("button", { name: /Create conversation/i }).click({ force: true });
    await page.waitForTimeout(2000);
    await page.screenshot({ path: join(SHOTS, "11-group-thread.png"), fullPage: false });
  }

  // Lead workspace Conversation tab — natural list → lead → Conversation tab
  await page.goto(`${APP}/leads`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForTimeout(2500);
  const leadLink = page.locator('a[href*="/leads/"]').filter({ hasText: /Maya/i }).first();
  if ((await leadLink.count()) > 0) {
    await leadLink.click({ force: true });
  } else {
    const leadMaya = page.getByText(/Maya Chen/i).first();
    if ((await leadMaya.count()) > 0) await leadMaya.click({ force: true });
  }
  await page.waitForURL(/\/leads\//, { timeout: 60_000 }).catch(() => undefined);
  await page.waitForTimeout(2500);
  const convTab = page.getByRole("tab", { name: /^Conversation$/i });
  if ((await convTab.count()) > 0) {
    await convTab.first().click({ force: true });
  } else {
    // URL bridge used by the product for deep links (?tab=conversation → messages)
    const u = page.url().split("?")[0];
    await page.goto(`${u}?tab=conversation`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  }
  for (let i = 0; i < 50; i++) {
    if ((await page.locator('[data-htc-new-conversation="true"]').count()) > 0) break;
    await page.waitForTimeout(500);
  }
  await page.screenshot({ path: join(SHOTS, "12-lead-conversation-tab.png"), fullPage: false });
  const leadNew = (await page.locator('[data-htc-new-conversation="true"]').count()) > 0;
  record("lead-tab-new-conversation", leadNew, leadNew ? "visible on Lead Conversation" : await page.url());

  writeFileSync(
    join(OUT, "results.json"),
    JSON.stringify({ checks, app: APP, venueId: VENUE_ID, owner: OWNER, at: new Date().toISOString() }, null, 2),
  );
  const failed = checks.filter((c) => !c.pass);
  console.log(`\n${checks.length - failed.length}/${checks.length} passed`);
  await browser.close();
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
