/**
 * Getting Started Setup Hub crop — YOUR SETUP JOURNEY → complete milestone 04.
 * Fixture: Sweet Daisy Barn & Farm (genuine; no Needs attention). Does not modify Willow Grove.
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, readFileSync, copyFileSync } from "node:fs";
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
const VENUE = "5c84e74e-355d-4ce1-9e6b-913a9267f543"; // Sweet Daisy Barn & Farm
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
    active_venue_id: VENUE,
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
      value: VENUE,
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
  // Wide content column, tall enough for all four milestones at readable scale
  const context = await browser.newContext({
    viewport: { width: 1280, height: 1800 },
    deviceScaleFactor: 2,
  });
  await context.addCookies(await staffCookies());
  const page = await context.newPage();
  await page.goto(`${APP}/setup-hub`, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(1200);
  if (await page.getByText(/I have reviewed and agree/i).count()) {
    await page.locator("text=I have reviewed and agree").click({ force: true });
    await page.getByRole("button", { name: /^Continue$/i }).click();
    await page.waitForTimeout(1500);
    await page.goto(`${APP}/setup-hub`, { waitUntil: "networkidle", timeout: 90000 });
  }

  // Hide chrome so the journey block is the only subject (screenshot crop still uses DOM bounds)
  await page.addStyleTag({
    content: `
      nav, aside, [data-sidebar], .htc-staff-sidebar,
      header[class*="top"], .htc-staff-topbar, [data-app-header] {
        display: none !important;
      }
      main, [role="main"] {
        margin: 0 !important;
        max-width: 100% !important;
        padding-inline: 2.5rem !important;
      }
    `,
  });
  await page.waitForTimeout(500);

  const bodyText = await page.locator("body").innerText();
  if (/Needs attention/i.test(bodyText)) {
    writeFileSync(join(OUT, "journey-fail.txt"), bodyText.slice(0, 6000));
    throw new Error("Fixture shows Needs attention — pick another venue");
  }
  const required = [
    "YOUR SETUP JOURNEY",
    "Make yourself at home",
    "Make HTC yours",
    "Protect your calendar",
    "Bring your business over",
    "Take a look, then go live",
  ];
  for (const label of required) {
    if (!bodyText.toLowerCase().includes(label.toLowerCase()) && !bodyText.includes(label)) {
      // case variants
      if (!bodyText.includes(label) && !new RegExp(label, "i").test(bodyText)) {
        writeFileSync(join(OUT, "journey-fail.txt"), bodyText.slice(0, 6000));
        throw new Error(`Missing: ${label}`);
      }
    }
  }
  // Order check for milestone titles as they appear
  const titles = [
    "Make HTC yours",
    "Protect your calendar",
    "Bring your business over",
    "Take a look, then go live",
  ];
  const idxs = titles.map((t) => bodyText.indexOf(t));
  if (!idxs.every((v, i) => i === 0 || v > idxs[i - 1])) {
    throw new Error(`Milestone order wrong: ${JSON.stringify(idxs)}`);
  }

  const journeyEyebrow = page.getByText(/YOUR SETUP JOURNEY/i).first();
  const m4 = page.getByText("Take a look, then go live").first();
  await journeyEyebrow.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);

  const topBox = await journeyEyebrow.boundingBox();
  const m4Box = await m4.boundingBox();
  if (!topBox || !m4Box) throw new Error("missing bounding boxes");

  // Include full m4 card: find the card container
  const m4Card = m4.locator("xpath=ancestor::*[contains(@class,'card') or self::article or self::li][1]");
  let bottomBox = m4Box;
  if (await m4Card.count()) {
    const b = await m4Card.boundingBox();
    if (b) bottomBox = b;
  } else {
    // fallback: sibling button row
    const btn = page.getByRole("button", { name: /Preview what’s ahead|Preview what's ahead/i }).first();
    if (await btn.count()) {
      const b = await btn.boundingBox();
      if (b) bottomBox = { x: Math.min(m4Box.x, b.x), y: m4Box.y, width: Math.max(m4Box.width, b.width), height: b.y + b.height - m4Box.y };
    }
  }

  // Horizontal: use main content width around journey section
  const main = page.locator("main").first();
  const mainBox = (await main.boundingBox()) ?? { x: 80, y: 0, width: 1120, height: 1800 };

  const padX = 8;
  const padTop = 4;
  const padBottom = 16;
  const x = Math.max(0, Math.floor(mainBox.x + padX));
  const y = Math.max(0, Math.floor(topBox.y - padTop));
  const right = Math.min(1280, Math.ceil(mainBox.x + mainBox.width - padX));
  const bottom = Math.min(1800, Math.ceil(bottomBox.y + bottomBox.height + padBottom));
  const width = right - x;
  const height = bottom - y;

  const rawPath = join(OUT, "setup-hub-journey-raw.png");
  await page.screenshot({
    path: rawPath,
    clip: { x, y, width, height },
  });

  // Fit into marketing frame 984×768 like original — cover (crop sides if needed) to keep text scale strong
  // Original composition is portrait-ish content in 984x768; prefer contain only if aspect close.
  const meta = await sharp(rawPath).metadata();
  const aspect = (meta.width ?? 1) / (meta.height ?? 1);
  const targetAspect = 984 / 768;
  console.log(JSON.stringify({ clip: { x, y, width, height }, raw: meta, aspect, targetAspect, idxs }));

  // Match original: fill the frame tightly (cover) with slight top bias so eyebrow stays
  await sharp(rawPath)
    .resize(984, 768, {
      fit: "cover",
      position: "top",
      withoutEnlargement: false,
    })
    .png({ compressionLevel: 9 })
    .toFile(DEST);

  // Also keep a contain variant for review comparison
  await sharp(rawPath)
    .resize(984, 768, {
      fit: "contain",
      background: { r: 248, g: 247, b: 243, alpha: 1 },
    })
    .png()
    .toFile(join(OUT, "setup-hub-journey-contain.png"));

  copyFileSync(DEST, join(OUT, "setup-hub-journey-cover.png"));
  writeFileSync(
    join(OUT, "journey-meta.json"),
    JSON.stringify(
      {
        venue: "Sweet Daisy Barn & Farm",
        venueId: VENUE,
        url: page.url(),
        clip: { x, y, width, height },
        idxs,
        at: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  await browser.close();
  console.log("OK", DEST);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
