import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mergeContent } from "@/lib/shared-merge/tokens";
import {
  allocateClientInitialsToken,
  buildClientInitialsToken,
  countClientInitialsAnchors,
  fillCompletedInitialsAnchors,
  isValidInitialsText,
  normalizeInitialsText,
  parseClientInitialsAnchors,
  presentInitialsAnchorsForSigning,
  slugifyInitialsLabel,
  validateInitialsCompletions,
} from "@/lib/contracts/initials-anchors";

describe("client initials anchors", () => {
  it("slugifies labels and builds tokens", () => {
    assert.equal(slugifyInitialsLabel("Cancellation Policy"), "cancellation_policy");
    assert.equal(buildClientInitialsToken("cancellation_policy"), "{{client_initials:cancellation_policy}}");
  });

  it("survives mergeContent (colon tokens are not {{word}} keys)", () => {
    const authored =
      "Policy.\n{{client_initials:cancellation_policy}}\nThanks {{first_name}}.";
    const merged = mergeContent(authored, { first_name: "Ada" });
    assert.equal(
      merged,
      "Policy.\n{{client_initials:cancellation_policy}}\nThanks Ada.",
    );
    assert.equal(countClientInitialsAnchors(merged), 1);
  });

  it("parses unique anchors in document order", () => {
    const body =
      "A {{client_initials:alpha}} B {{client_initials:beta}} C {{client_initials:alpha}}";
    const anchors = parseClientInitialsAnchors(body);
    assert.deepEqual(
      anchors.map((a) => a.key),
      ["alpha", "beta"],
    );
    assert.equal(anchors[0]?.label, "Alpha");
  });

  it("allocates spot_n when label is blank", () => {
    const a = allocateClientInitialsToken("", "");
    assert.match(a.token, /^\{\{client_initials:spot_\d+\}\}$/);
    const b = allocateClientInitialsToken(`x ${a.token}`, "");
    assert.notEqual(a.key, b.key);
  });

  it("validates initials text and completions", () => {
    assert.equal(normalizeInitialsText(" j d "), "JD");
    assert.equal(isValidInitialsText("JD"), true);
    assert.equal(isValidInitialsText(""), false);
    assert.equal(isValidInitialsText("123"), false);

    const content = "Go {{client_initials:rules}}";
    const missing = validateInitialsCompletions(content, []);
    assert.equal(missing.ok, false);

    const ok = validateInitialsCompletions(content, [{ key: "rules", text: "jd" }]);
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.deepEqual(ok.normalized, [{ key: "rules", label: "Rules", text: "JD" }]);
    }
  });

  it("presents blanks and fills evidence at render time only", () => {
    const stored = "Note {{client_initials:deposit}} here.";
    assert.equal(
      presentInitialsAnchorsForSigning(stored),
      "Note Initials — Deposit: __________ here.",
    );
    assert.equal(
      fillCompletedInitialsAnchors(stored, [
        { anchorKey: "deposit", initialsText: "JD", signerName: "Jane Doe" },
      ]),
      "Note Initials — Deposit: JD (Jane Doe) (electronically initialed) here.",
    );
    // Stored body unchanged by helpers (callers pass copies).
    assert.match(stored, /\{\{client_initials:deposit\}\}/);
  });
});
