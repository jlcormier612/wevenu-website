import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const require = createRequire(join(process.cwd(), "package.json"));
const { chromium } = require("playwright");

const BASE = "http://localhost:3001";
const OUT = "/tmp/htc-mkt-launch/docs/qa/marketing-launch-alignment/shots/previews";
mkdirSync(OUT, { recursive: true });

async function dismissCookies(page: import("playwright").Page) {
  const btn = page.getByRole("button", { name: /Essential only/i }).first();
  if (await btn.isVisible().catch(() => false)) {
    await btn.click();
    await page.waitForTimeout(300);
  }
}

async function shot(page: import("playwright").Page, name: string) {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
}

async function captureViewport(label: string, viewport: { width: number; height: number }, isMobile = false) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: isMobile ? 2 : 1,
    isMobile,
    hasTouch: isMobile,
  });
  const page = await context.newPage();

  await page.goto(`${BASE}/getting-started`, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForTimeout(800);
  await dismissCookies(page);
  await page.locator("#make-it-yours").scrollIntoViewIfNeeded();
  if (isMobile) {
    const img = page.locator("#make-it-yours img").first();
    if (await img.count()) await img.scrollIntoViewIfNeeded();
  }
  await page.waitForTimeout(350);
  await shot(page, `${label}-getting-started-setup-hub`);

  await page.goto(`${BASE}/features`, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForTimeout(800);
  await dismissCookies(page);
  await page.locator("#features-showroom").scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  // Communication is 4th collection (0-based index 3) — click nav button by accessible name
  const nav = page.getByRole("tab", { name: /Communication/i }).or(
    page.locator('button.fs-nav-item', { hasText: "Communication" }),
  ).first();
  await nav.waitFor({ state: "attached", timeout: 10000 });
  await nav.evaluate((el: HTMLElement) => el.click());
  await page.waitForTimeout(900);
  const toggle = page.locator(".fs-inventory-toggle").first();
  await toggle.evaluate((el: HTMLElement) => el.click());
  await page.waitForTimeout(700);
  const privateItem = page.getByText("Private, one-to-one conversations");
  const visible = await privateItem.isVisible().catch(() => false);
  writeFileSync(join(OUT, `${label}-features-debug.txt`), `visible=${visible}\nurl=${page.url()}\n`);
  if (visible) await privateItem.scrollIntoViewIfNeeded();
  else await page.locator(".fs-inventory-panel").first().scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(300);
  await shot(page, `${label}-features-conversations`);

  await page.goto(`${BASE}/product`, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForTimeout(800);
  await dismissCookies(page);
  await page.getByText("Keep everyone connected. Not every conversation needs everyone.").scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot(page, `${label}-platform-comms`);

  await browser.close();
}

async function main() {
  await captureViewport("desktop", { width: 1280, height: 900 }, false);
  await captureViewport("mobile", { width: 390, height: 844 }, true);
  console.log("OK previews →", OUT);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
