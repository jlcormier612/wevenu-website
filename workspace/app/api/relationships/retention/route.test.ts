import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { roleHasPermission } from "../../../../lib/program4/permissions";

const route = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "route.ts"), "utf8");

describe("relationship retention authorization", () => {
  it("requires edit_relationships on the server before archive or delete", () => {
    assert.match(route, /requireWorkspaceStaff\("edit_relationships"\)/);
    assert.equal(roleHasPermission("owner", "edit_relationships"), true);
    assert.equal(roleHasPermission("administrator", "edit_relationships"), true);
    assert.equal(roleHasPermission("sales", "edit_relationships"), true);
    assert.equal(roleHasPermission("viewer", "edit_relationships"), false);
    assert.equal(roleHasPermission("support", "edit_relationships"), false);
    assert.equal(roleHasPermission("finance", "edit_relationships"), false);
    assert.equal(roleHasPermission("marketing", "edit_relationships"), false);
  });

  it("does not delete until the confirmed action is delete", () => {
    assert.match(route, /action !== "delete"/);
    assert.match(route, /permanentlyDeleteRelationship/);
    assert.match(route, /removeProgram3RecordsForRelationship/);
    assert.doesNotMatch(route, /stripe\.customers\.del|subscriptions\.cancel/);
  });
});
