/**
 * Desktop + mobile screenshots of corrected EO client selection / approval summary.
 * Uses the same EventOrderDocumentView component as /order/{token} via a local
 * Next.js server (corrected code — Sandbox deploy not yet authorized).
 *
 * Env: ORDER_TOKEN (required), BASE_URL (default http://127.0.0.1:3460)
 * Run: ORDER_TOKEN=... npx tsx scripts/qa/eo-approve-pricing-screenshots.mts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// Prefer workspace playwright; fall back to a known local install.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require(
  (() => {
    try {
      return require.resolve("playwright");
    } catch {
      return "/Users/jensmac/Developer/wevenu-website/node_modules/playwright";
    }
  })(),
);

const token = process.env.ORDER_TOKEN?.trim();
if (!token) {
  console.error("ORDER_TOKEN required");
  process.exit(1);
}
const base = (process.env.BASE_URL ?? "http://127.0.0.1:3460").replace(/\/$/, "");
const outDir = join("/tmp/htc-pr240-corrections", "tmp", "eo-approve-pricing", "screenshots");
mkdirSync(outDir, { recursive: true });

async function shot(name: string, width: number, height: number) {
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width, height } });
  const url = `${base}/order/${encodeURIComponent(token)}`;
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.locator('[data-testid="order-approve-summary"]').waitFor({ timeout: 30000 });
  // Select Buffet Dinner via its label text (radio is inside the label).
  const buffetLabel = page.locator("label").filter({ hasText: "Buffet Dinner" }).first();
  await buffetLabel.click({ timeout: 15000 });
  await page.getByTestId("order-choice-extras").filter({ hasText: "$1,800" }).waitFor({ timeout: 10000 });
  await page.getByTestId("order-commitment-additional-total").filter({ hasText: "$1,960" }).waitFor({ timeout: 5000 });
  // Scroll summary into view for the shot.
  await page.getByTestId("order-approve-summary").scrollIntoViewIfNeeded();
  const path = join(outDir, name);
  await page.screenshot({ path, fullPage: true });
  await browser.close();
  return path;
}

const desktop = await shot("client-approve-summary-desktop.png", 1280, 900);
const mobile = await shot("client-approve-summary-mobile.png", 390, 844);
const manifest = { base, tokenPrefix: token.slice(0, 12), desktop, mobile, at: new Date().toISOString() };
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
