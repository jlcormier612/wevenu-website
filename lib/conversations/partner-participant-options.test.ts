import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

describe("partner participant options", () => {
  it("relationship conversations API ensures partner contacts are selectable", () => {
    const route = readFileSync(
      resolve("app/api/conversations/relationship/[relationshipId]/route.ts"),
      "utf8",
    );
    assert.match(route, /ensurePartnerContactOption/);
    assert.match(route, /partner_email/);
    assert.match(route, /partner_first_name/);
  });

  it("helper find-or-creates Partner contacts without inventing empty partners", () => {
    const src = readFileSync(
      resolve("lib/conversations/partner-participant-options.ts"),
      "utf8",
    );
    assert.match(src, /ensurePartnerContactOption/);
    assert.match(src, /relationship: "partner"/);
    assert.match(src, /if \(!email && !first\) return null/);
  });
});
