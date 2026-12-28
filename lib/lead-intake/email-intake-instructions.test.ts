/**
 * Settings copy must not tell venues to use marketplace controls that are not confirmed.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

const section = readFileSync(resolve("components/settings/email-intake-section.tsx"), "utf8");
const onboarding = readFileSync(resolve("lib/onboarding/types.ts"), "utf8");

describe("email intake venue instructions", () => {
  it("covers any inquiry source by forwarding, without calling a marketplace connected", () => {
    assert.match(section, /name: "Other inquiry sources"/);
    assert.match(section, /Create an automatic forwarding rule for those notifications\./);
    assert.doesNotMatch(section, /connect(ed)? (to |your )?(The Knot|WeddingWire|Here Comes The Guide)/i);
  });

  it("does not present Zola as a supported intake or setup option", () => {
    assert.doesNotMatch(section, /\bZola\b/);
    assert.doesNotMatch(onboarding, /Zola/);
  });

  it("does not tell venues to add this address as a Knot or WeddingWire recipient", () => {
    assert.doesNotMatch(section, /additional recipient/);
    assert.doesNotMatch(section, /notification recipient/);
    assert.doesNotMatch(section, /alongside your venue email/);
  });

  it("sends The Knot and WeddingWire inquiries through the venue's own email rule", () => {
    assert.match(section, /Sign in to your WeddingPro account\./);
    assert.match(section, /Create an automatic forwarding rule in your email account using the Gmail or Outlook instructions\./);
  });

  it("does not claim the HCTG listing address is venue-editable", () => {
    assert.match(section, /If your listing allows additional inquiry recipients/);
    assert.doesNotMatch(section, /usually the venue contact email/);
  });

  it("tells venues to forward only inquiry mail and confirm in Leads", () => {
    assert.match(section, /create a filter that matches your inquiry notifications/);
    const guide = readFileSync(resolve("lib/help-guides/integration-setup-articles.ts"), "utf8");
    assert.match(guide, /send a test inquiry and check that it appears in your Leads workspace/);
  });
});
