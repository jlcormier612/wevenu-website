/**
 * Framed Setup Hub capture — all four milestones visible in 984×768 marketing box.
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const { createClient } = require("@supabase/supabase-js");
const { chromium } = require("playwright");
const ssrUtils = require("@supabase/ssr/dist/main/utils/index.js");
const sharp = require("sharp");

for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m && !process.env[m[1]!.trim()]) process.env[m[1]!.trim()] = m[2]!.trim();
}

const APP = "https://app.sandbox.hellotocheers.com";
const WILLOW = "31f38b79-eb99-4ebc-81bc-af85767b42aa";
const EMAIL = "jennifer@hellotocheers.com";
const OUT = "/tmp/htc-mkt-launch/docs/qa/marketing-launch-alignment/shots";
const DEST =
  "/tmp/htc-mkt-launch/marketing/public/marketing/getting-started/getting-started-setup-hub-overview.png";
mkdirSync(OUT, { recursive: true });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false },
});
const anon = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
  auth: { persistSession: false },
});

async function staffCookies() {
  const { data: link } = await admin.auth.admin.generateLink({ type: "magiclink", email: EMAIL });
  const { data: otp, error } = await anon.auth.verifyOtp({
    type: "email",
    token_hash: link!.properties!.hashed_token!,
  });
  if (error || !otp?.session) throw error ?? new Error("session");
  await admin.from("venue_staff_active_context").upsert({
    user_id: otp.session.user.id,
    active_venue_id: WILLOW,
  });
  const cookieName = "sb-wvpsldwwjqdannqasrdf-auth-token";
  const encoded = "base64-" + ssrUtils.stringToBase64URL(JSON.stringify(otp.session));
  return [
    ...ssrUtils.createChunks(cookieName, encoded).map((c: { name: string; value: string }) => ({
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
      value: WILLOW,
      domain: "app.sandbox.hellotocheers.com",
      path: "/",
      httpOnly: false,
      secure: true,
      sameSite: "Lax" as const,
    },
  ];
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1600 },
    deviceScaleFactor: 2,
  });
  await context.addCookies(await staffCookies());
  const page = await context.newPage();
  await page.goto(`${APP}/setup-hub`, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(1500);
  if (await page.getByText(/I have reviewed and agree/i).count()) {
    await page.locator("text=I have reviewed and agree").click({ force: true });
    await page.getByRole("button", { name: /^Continue$/i }).click();
    await page.waitForTimeout(1500);
    await page.goto(`${APP}/setup-hub`, { waitUntil: "networkidle", timeout: 90000 });
  }

  // Collapse chrome that crowds the marketing crop: hide sticky/app chrome sidebar + top bar where possible
  await page.addStyleTag({
    content: `
      nav[aria-label="Main"], aside, [data-sidebar], .htc-staff-sidebar, [class*="sidebar"] {
        display: none !important;
      }
      header[class*="top"], [data-app-header], .htc-staff-topbar {
        /* keep venue identity lightly if present */
      }
      main, [role="main"] {
        margin-left: 0 !important;
        max-width: 100% !important;
      }
    `,
  });
  await page.waitForTimeout(800);

  // Ensure milestone 04 is in view
  const m4 = page.getByText("Take a look, then go live").first();
  await m4.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  // Scroll back so intro + all milestones fit: find heading "Make yourself at home"
  const journey = page.getByText("Make yourself at home").first();
  if (await journey.count()) await journey.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);

  const bodyText = await page.locator("body").innerText();
  const required = [
    "Make HTC yours",
    "Protect your calendar",
    "Bring your business over",
    "Take a look, then go live",
  ];
  for (const label of required) {
    if (!bodyText.includes(label)) throw new Error(`missing ${label}`);
  }

  // Prefer clipping around the milestone list container
  let box =
    (await page.locator("main").first().boundingBox()) ??
    { x: 0, y: 0, width: 1440, height: 1600 };

  // Expand vertically to include m4 if clipped
  const m4box = await m4.boundingBox();
  if (m4box) {
    const bottom = m4box.y + m4box.height + 48;
    const top = Math.max(0, Math.min(box.y, (await journey.boundingBox())?.y ?? box.y) - 24);
    box = {
      x: Math.max(0, box.x),
      y: top,
      width: Math.min(box.width, 1440 - Math.max(0, box.x)),
      height: Math.min(bottom - top, 1600 - top),
    };
  }

  const rawPath = join(OUT, "setup-hub-framed-raw.png");
  await page.screenshot({
    path: rawPath,
    clip: {
      x: Math.floor(box.x),
      y: Math.floor(box.y),
      width: Math.floor(box.width),
      height: Math.floor(box.height),
    },
  });

  // Fit into 984×768 preserving as much content as possible (contain with linen pad)
  const LINEN = { r: 243, g: 240, b: 233, alpha: 1 };
  await sharp(rawPath)
    .resize(984, 768, {
      fit: "contain",
      background: LINEN,
      withoutEnlargement: false,
    })
    .png({ compressionLevel: 9 })
    .toFile(DEST);

  // Also keep a sharper 2x for review
  await sharp(rawPath)
    .resize(1968, 1536, { fit: "contain", background: LINEN })
    .png()
    .toFile(join(OUT, "setup-hub-marketing-framed-2x.png"));

  writeFileSync(
    join(OUT, "framed-meta.json"),
    JSON.stringify({ box, url: page.url(), at: new Date().toISOString() }, null, 2),
  );
  await browser.close();
  console.log("OK", DEST);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
