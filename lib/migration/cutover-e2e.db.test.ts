import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, type TestContext } from "node:test";

import { withLocalDbSchemaLockSync } from "@/lib/test/local-db-schema-lock";
import { localMigrationApplied } from "@/lib/test/apply-local-migrations";

const LOCAL_URL = process.env.HTC_LOCAL_DATABASE_URL
  ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

const MIGRATIONS = [
  resolve("supabase/migrations/20261316000000_event_availability_assert.sql"),
  resolve("supabase/migrations/20261317000000_event_availability_write_enforcement.sql"),
  resolve("supabase/migrations/20261318000000_tour_capacity_enforcement.sql"),
  resolve("supabase/migrations/20261319000000_event_turnaround_enforcement.sql"),
  resolve("supabase/migrations/20261320000000_availability_correction_pass.sql"),
  resolve("supabase/migrations/20261321000000_calendar_block_recurrence_coverage.sql"),
  resolve("supabase/migrations/20261322000000_tour_booking_atomicity.sql"),
  resolve("supabase/migrations/20261323000000_bring_business_cutover.sql"),
];
const CASES = resolve("lib/migration/cutover-e2e.db.sql");

function psql(args: string[], extra?: { timeoutMs?: number }): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync("psql", [LOCAL_URL, "-v", "ON_ERROR_STOP=1", ...args], {
    encoding: "utf8",
    timeout: extra?.timeoutMs ?? 90_000,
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

function applySql(file: string): void {
  if (localMigrationApplied(file, LOCAL_URL)) return;
  let last = { status: 1 as number | null, stdout: "", stderr: "" };
  for (let attempt = 0; attempt < 6; attempt++) {
    last = psql(["-f", file]);
    if (last.status === 0) return;
    if (!/tuple concurrently updated|deadlock detected/i.test(`${last.stderr}\n${last.stdout}`)) break;
  }
  assert.equal(last.status, 0, last.stderr || last.stdout);
}

function withSchemaLock<T>(fn: () => T): T {
  return withLocalDbSchemaLockSync(fn);
}

describe("cutover realistic migration E2E", () => {
  it("imports the fixture and the venue can run the business after cutover", (t: TestContext) => {
    if (!localDbAvailable()) {
      t.skip("local Postgres is not running");
      return;
    }
    withSchemaLock(() => {
      for (const file of MIGRATIONS) applySql(file);
      const cases = readFileSync(CASES, "utf8");
      const run = psql(["-c", `begin;\n${cases}\nrollback;`], { timeoutMs: 90_000 });
      assert.equal(run.status, 0, run.stderr || run.stdout);
      const notice = `${run.stderr}\n${run.stdout}`;
      const jsonLine = notice.split("\n").find((line) => line.includes("CUTOVER_E2E_JSON"));
      assert.ok(jsonLine, `expected CUTOVER_E2E_JSON notice, got:\n${notice}`);
      const raw = jsonLine.replace(/^.*CUTOVER_E2E_JSON\s*/, "").trim();
      const report = JSON.parse(raw) as Record<string, unknown>;
      assert.equal(report.operational, true, JSON.stringify(report));
      t.diagnostic(JSON.stringify(report));
    });
  });
});
