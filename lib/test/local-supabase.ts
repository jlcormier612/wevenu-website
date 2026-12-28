/**
 * The local Supabase API for database tests. These tests insert and delete
 * rows, so they never read the app's own SUPABASE_* settings: a terminal set
 * up for Sandbox or Production would point them at a live database.
 */
export function localSupabaseUrl(override = process.env.HTC_LOCAL_SUPABASE_URL): string {
  const url = override ?? "http://127.0.0.1:54321";
  if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) {
    throw new Error("Database tests only run against a local Supabase.");
  }
  return url;
}

/** The published demo key every local Supabase ships with. Not a secret. */
export const LOCAL_SUPABASE_SERVICE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

/** The published demo anon key every local Supabase ships with. Not a secret. */
export const LOCAL_SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
