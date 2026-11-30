import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { findExistingPartnerContact } from "@/lib/conversations/partner-participant-options";

describe("partner participant options", () => {
  it("relationship conversations API ensures partner contacts are selectable", () => {
    const route = readFileSync(
      resolve("app/api/conversations/relationship/[relationshipId]/route.ts"),
      "utf8",
    );
    assert.match(route, /ensurePartnerContactOption/);
  });

  it("helper find-or-creates Partner contacts without inventing empty partners", () => {
    const src = readFileSync(resolve("lib/conversations/partner-participant-options.ts"), "utf8");
    assert.match(src, /ensurePartnerContactOption/);
    assert.match(src, /relationship: "partner"/);
    assert.match(src, /findExistingPartnerContact/);
  });

  it("matches only by email when partner email is known (idempotent, no wrong contact)", () => {
    const rows = [
      {
        id: "parent-1",
        first_name: "Pat",
        last_name: "Parent",
        email: "pat@example.test",
        relationship: "parent",
      },
      {
        id: "partner-old",
        first_name: "Someone",
        last_name: "Else",
        email: null,
        relationship: "partner",
      },
      {
        id: "jordan",
        first_name: "Jordan",
        last_name: "Reed",
        email: "jordan.pc-inbox+disposable@example.test",
        relationship: "partner",
      },
    ];
    const match = findExistingPartnerContact(rows, {
      partnerFirstName: "Jordan",
      partnerLastName: "Reed",
      partnerEmail: "jordan.pc-inbox+disposable@example.test",
    });
    assert.equal(match?.id, "jordan");
  });

  it("does not claim a differently named partner-role contact", () => {
    const rows = [
      {
        id: "other-partner",
        first_name: "Alex",
        last_name: null,
        email: "alex@example.test",
        relationship: "partner",
      },
    ];
    const match = findExistingPartnerContact(rows, {
      partnerFirstName: "Jordan",
      partnerLastName: null,
      partnerEmail: "jordan@example.test",
    });
    assert.equal(match, null);
  });

  it("reuses same-named partner contact when email drifted (no duplicate)", () => {
    const rows = [
      {
        id: "jordan-original",
        first_name: "Jordan",
        last_name: null,
        email: "pc.sbx.jordan+delivery@hellotocheers.com",
        relationship: "partner",
      },
      {
        id: "parker",
        first_name: "Parker",
        last_name: "Planner",
        email: "parker@example.test",
        relationship: "planner",
      },
    ];
    const match = findExistingPartnerContact(rows, {
      partnerFirstName: "Jordan",
      partnerLastName: "Reed",
      partnerEmail: "jordan.pc-inbox+disposable@example.test",
    });
    assert.equal(match?.id, "jordan-original");
  });

  it("when email absent, matches partner-role contact by first name only", () => {
    const rows = [
      {
        id: "parent-1",
        first_name: "Pat",
        last_name: null,
        email: null,
        relationship: "parent",
      },
      {
        id: "jordan",
        first_name: "Jordan",
        last_name: null,
        email: null,
        relationship: "partner",
      },
    ];
    const match = findExistingPartnerContact(rows, {
      partnerFirstName: "Jordan",
      partnerLastName: null,
      partnerEmail: null,
    });
    assert.equal(match?.id, "jordan");
  });

  it("repeated ensure with same email stays idempotent (same contact id)", () => {
    const rows = [
      {
        id: "jordan",
        first_name: "Jordan",
        last_name: "Reed",
        email: "jordan@example.test",
        relationship: "partner",
      },
    ];
    const a = findExistingPartnerContact(rows, {
      partnerFirstName: "Jordan",
      partnerLastName: "Reed",
      partnerEmail: "jordan@example.test",
    });
    const b = findExistingPartnerContact(rows, {
      partnerFirstName: "Jordan",
      partnerLastName: "Reed",
      partnerEmail: "Jordan@example.test",
    });
    assert.equal(a?.id, "jordan");
    assert.equal(b?.id, "jordan");
  });
});
