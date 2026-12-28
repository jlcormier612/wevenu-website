import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";

import { localSupabaseUrl } from "@/lib/test/local-supabase";

it("database tests refuse a live database", () => {
  assert.equal(localSupabaseUrl(undefined), "http://127.0.0.1:54321");
  assert.throws(() => localSupabaseUrl("https://example.supabase.co"), /local Supabase/);
});

it("no database test takes its address or key from the app's settings", () => {
  const files = readdirSync("lib", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".db.test.ts"));
  assert.ok(files.length > 20);
  // Setting them to the local values is fine; reading them is not.
  for (const file of files) {
    assert.doesNotMatch(
      readFileSync(join("lib", file), "utf8"),
      /process\.env\.(NEXT_PUBLIC_SUPABASE_URL|SUPABASE_URL|SUPABASE_SERVICE_ROLE_KEY)(?! = )/,
      file,
    );
  }
});
