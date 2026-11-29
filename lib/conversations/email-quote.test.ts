import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitEmailQuoteForDisplay } from "@/lib/conversations/email-quote";

describe("splitEmailQuoteForDisplay", () => {
  it("keeps the new reply and isolates Gmail-style quoted history", () => {
    const body = [
      "I think I'm good for now! Will reach out when i do - thanks for checking!",
      "",
      "On Sat, Nov 28, 2026 at 5:23 PM Hello to Cheers <noreply@hellotocheers.com>",
      "wrote:",
      "> Hi Grace,",
      "> Just saying Hi!",
    ].join("\n");
    const split = splitEmailQuoteForDisplay(body);
    assert.match(split.visible, /I think I'm good for now/);
    assert.doesNotMatch(split.visible, /noreply@hellotocheers/);
    assert.ok(split.quoted);
    assert.match(split.quoted!, /On Sat, Nov 28/);
  });
});
