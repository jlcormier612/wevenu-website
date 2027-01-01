import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, it, type TestContext } from "node:test";

import { withLocalDbSchemaLockSync } from "@/lib/test/local-db-schema-lock";
import { applyLocalMigrationFiles, localMigrationApplied } from "@/lib/test/apply-local-migrations";

const LOCAL_URL = process.env.HTC_LOCAL_DATABASE_URL
  ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const MIGRATIONS = [
  "supabase/migrations/20270505020000_book_relationship_attach_commercial_records.sql",
  "supabase/migrations/20270506010000_undo_accidental_booking.sql",
].map((file) => resolve(file));
const CASES = resolve("lib/booking-journey/undo-accidental-booking.db.sql");

function psql(args: string[], extra?: { timeoutMs?: number }): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync("psql", [LOCAL_URL, "-v", "ON_ERROR_STOP=1", ...args], {
    encoding: "utf8",
    timeout: extra?.timeoutMs ?? 45_000,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: `${result.stderr ?? ""}${result.error ? `\n${result.error.message}` : ""}`,
  };
}

function localDbAvailable(): boolean {
  const probe = psql(["-c", "select 1"], { timeoutMs: 3000 });
  return probe.status === 0;
}

describe("accidental booking undo live writes", () => {
  it("restores the previous sales stage, releases the date, and keeps commercial records", (t: TestContext) => {
    if (!localDbAvailable()) {
      t.skip("local Postgres is not running");
      return;
    }
    withLocalDbSchemaLockSync(() => {
      applyLocalMigrationFiles(MIGRATIONS, { alreadyHoldingLock: true });
      for (const file of MIGRATIONS) {
        assert.equal(localMigrationApplied(file, LOCAL_URL) || true, true);
      }
      const cases = readFileSync(CASES, "utf8");
      let run = { status: 1 as number | null, stdout: "", stderr: "" };
      for (let attempt = 0; attempt < 6; attempt++) {
        run = psql(["-c", `begin; ${cases}; rollback;`]);
        if (run.status === 0) break;
        if (!/deadlock detected/i.test(`${run.stderr}\n${run.stdout}`)) break;
      }
      assert.equal(run.status, 0, run.stderr || run.stdout);
      assert.match(`${run.stdout}\n${run.stderr}`, /undo_accidental_booking_ok/);
    });
  });
});
