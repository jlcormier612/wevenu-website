/**
 * Venue / app-host search visibility.
 * Sandbox app hosts must not appear in public search results.
 * Production app hosts are also non-marketing — default noindex for app UI.
 */

export function isAppHostSearchNonPublic(): boolean {
  const env = (
    process.env.HTC_ENVIRONMENT?.trim() ||
    process.env.EnvironmentName?.trim() ||
    ""
  ).toLowerCase();
  if (env === "sandbox") return true;

  const app = (
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_PRODUCT_APP_URL?.trim() ||
    ""
  ).toLowerCase();
  if (app.includes("sandbox.hellotocheers.com")) return true;
  if (app.includes("localhost") || app.includes("127.0.0.1")) return true;

  // Production venue-app is an authenticated product surface, not a marketing index target.
  // Always noindex app hosts so login/forgot-password do not enter Google.
  return true;
}

export function appHostIsSandbox(): boolean {
  const env = (
    process.env.HTC_ENVIRONMENT?.trim() ||
    process.env.EnvironmentName?.trim() ||
    ""
  ).toLowerCase();
  if (env === "sandbox") return true;
  const app = (
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_PRODUCT_APP_URL?.trim() ||
    ""
  ).toLowerCase();
  return app.includes("sandbox.hellotocheers.com");
}
