import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { updateVenueFields } from "./repository";

function makeFakeClient(result: { data: unknown; error: unknown }) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const chain = {
    update(...args: unknown[]) {
      calls.push({ method: "update", args });
      return chain;
    },
    eq(...args: unknown[]) {
      calls.push({ method: "eq", args });
      return chain;
    },
    select(...args: unknown[]) {
      calls.push({ method: "select", args });
      return chain;
    },
    async maybeSingle() {
      calls.push({ method: "maybeSingle", args: [] });
      return result;
    },
  };
  return {
    calls,
    client: {
      from(table: string) {
        calls.push({ method: "from", args: [table] });
        return chain;
      },
    },
  };
}

describe("updateVenueFields silent-save guard", () => {
  it("throws when RLS filters out the row (data null, error null)", async () => {
    const { client, calls } = makeFakeClient({ data: null, error: null });
    await assert.rejects(
      () => updateVenueFields(client as never, "venue-1", { name: "New Name" }),
      /Could not save venue settings/,
    );
    assert.deepEqual(
      calls.map((c) => c.method),
      ["from", "update", "eq", "select", "maybeSingle"],
    );
  });

  it("succeeds when a row id is returned", async () => {
    const { client } = makeFakeClient({ data: { id: "venue-1" }, error: null });
    await assert.doesNotReject(() =>
      updateVenueFields(client as never, "venue-1", { name: "New Name" }),
    );
  });

  it("rethrows PostgREST errors", async () => {
    const boom = new Error("permission denied");
    const { client } = makeFakeClient({ data: null, error: boom });
    await assert.rejects(
      () => updateVenueFields(client as never, "venue-1", { name: "New Name" }),
      (err) => err === boom,
    );
  });
});

describe("owner RLS migration and remaining venue update callers", () => {
  const root = process.cwd();

  it("replaces legacy owner_user_id checks with venue_staff helpers and guards HQ operator policies", () => {
    const sql = readFileSync(
      path.join(root, "supabase/migrations/20270423010000_owner_rls_use_venue_staff_ownership.sql"),
      "utf8",
    );
    const executable = sql
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("--"))
      .join("\n");

    for (const policy of [
      "venues_update",
      "venues_delete",
      "venue_staff_insert",
      "venue_staff_update",
      '"venue owner manages client contacts"',
      '"venue owner manages portal sessions"',
      "eva_all",
      "venues_manage_invitations",
      "venues_manage_reviews",
      "venues_see_vendor_availability",
      "venues_see_vendor_faqs",
      "venues_see_vendor_packages",
    ]) {
      assert.match(executable, new RegExp(`create policy ${policy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} on `));
    }

    assert.doesNotMatch(executable, /drop policy[^;]*venues_insert/i);
    assert.doesNotMatch(executable, /create policy[\s\S]*owner_user_id/i);
    assert.match(executable, /create or replace function public\.current_user_is_owner_or_administrator\(\)/);
    assert.match(executable, /create trigger non_owner_protect_venue_owner_id/);
    assert.match(executable, /\(select public\.current_user_venue_id\(\)\)/);
    assert.match(executable, /\(select public\.current_user_is_owner\(\)\)/);
    assert.match(executable, /\(select public\.current_user_is_owner_or_administrator\(\)\)/);
    assert.match(executable, /\(select public\.hq_operator_active_venue_id\(\)\) is null/);
    // venues_delete stays Owner-only
    const deleteBlock = executable.slice(
      executable.indexOf("create policy venues_delete"),
      executable.indexOf("drop policy if exists venue_staff_insert"),
    );
    assert.match(deleteBlock, /current_user_is_owner\(\)/);
    assert.doesNotMatch(deleteBlock, /current_user_is_owner_or_administrator/);
  });

  it("checks returned row id in tour preferences and availability actions", () => {
    const tours = readFileSync(path.join(root, "lib/tours/service.ts"), "utf8");
    const avail = readFileSync(path.join(root, "app/(app)/settings/availability-actions.ts"), "utf8");
    assert.match(tours, /\.update\(dbPatch\)\s*\.eq\("id", venue\.id\)\s*\.select\("id"\)\s*\.maybeSingle\(\)/);
    assert.equal((avail.match(/\.select\("id"\)\s*\.maybeSingle\(\)/g) ?? []).length >= 2, true);
  });
});
