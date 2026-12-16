/**
 * Source-attribution product decisions: freeze vs editable source, Other vs
 * Not recorded, Client original inquiry source, and blank manual create.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  originalInquirySourceDisplay,
  reportingSourceDisplayLabel,
  reportingSourceGroupKey,
  UNKNOWN_SOURCE_KEY,
  UNKNOWN_SOURCE_LABEL,
} from "@/lib/attribution/source";
import { resolveLeadSourceKey } from "@/lib/leads/constants";

describe("frozen vs editable source", () => {
  it("keeps reporting on acquisition_source helpers, not operational leads.source", () => {
    const bookings = readFileSync(resolve("lib/metrics/bookings-by-source.ts"), "utf8");
    const sales = readFileSync(resolve("lib/metrics/lifecycle-booking.ts"), "utf8");
    assert.match(bookings, /acquisition_source/);
    assert.match(sales, /acquisition_source/);
    assert.doesNotMatch(
      readFileSync(resolve("lib/attribution/bookings-by-source.ts"), "utf8"),
      /leads\.source/,
    );
  });

  it("freeze trigger still preserves a known acquisition_source", () => {
    const sql = readFileSync(
      resolve("supabase/migrations/20261420000000_unknown_email_acquisition_correction.sql"),
      "utf8",
    );
    assert.match(sql, /leads_acquisition_source_freeze/);
    assert.match(
      sql,
      /old\.acquisition_source is not null\s+and old\.acquisition_source is distinct from 'email_parsed_generic'/,
    );
    assert.match(sql, /new\.acquisition_source := old\.acquisition_source/);
  });
});

describe("Other vs Not recorded", () => {
  it("displays explicit other as Other and blank as Not recorded", () => {
    assert.equal(reportingSourceGroupKey("other"), "other");
    assert.equal(reportingSourceDisplayLabel("other"), "Other");
    assert.equal(reportingSourceGroupKey(null), UNKNOWN_SOURCE_KEY);
    assert.equal(reportingSourceDisplayLabel(null), UNKNOWN_SOURCE_LABEL);
    assert.equal(reportingSourceDisplayLabel(""), UNKNOWN_SOURCE_LABEL);
    assert.equal(reportingSourceDisplayLabel("email"), "Email");
    assert.equal(reportingSourceDisplayLabel("phone"), "Phone");
  });
});

describe("Client original inquiry source", () => {
  it("resolves through clients.lead_id frozen acquisition_source", () => {
    const booked = readFileSync(resolve("app/(app)/clients/[id]/booked-workspace-detail.tsx"), "utf8");
    assert.match(booked, /client\.leadId/);
    assert.match(booked, /acquisition_source/);
    assert.match(booked, /originalInquirySourceDisplay\(leadRow\?\.acquisition_source\)/);
    assert.doesNotMatch(booked, /LEAD_SOURCES\.find/);
  });

  it("shows Original inquiry source and keeps View original lead", () => {
    const detail = readFileSync(resolve("components/events/event-detail.tsx"), "utf8");
    assert.match(detail, /Original inquiry source/);
    assert.match(detail, /data-testid="original-inquiry-source"/);
    assert.match(detail, /data-testid="view-original-lead"/);
    const contact = readFileSync(resolve("components/events/booking-contact-summary.tsx"), "utf8");
    assert.match(contact, /Original inquiry source/);
    assert.doesNotMatch(contact, /Select source/);
  });

  it("maps frozen values with reporting labels", () => {
    assert.equal(originalInquirySourceDisplay("other"), "Other");
    assert.equal(originalInquirySourceDisplay(null), "Not recorded");
    assert.equal(originalInquirySourceDisplay("referral"), "Referral");
    assert.equal(originalInquirySourceDisplay("wedding_wire"), "WeddingWire");
  });
});

describe("blank manual create vs explicit other", () => {
  it("does not default blank create to other", () => {
    const core = readFileSync(resolve("lib/leads/service.ts"), "utf8");
    const slice = core.slice(
      core.indexOf("async function createLeadCore"),
      core.indexOf("export async function createLead"),
    );
    assert.doesNotMatch(slice, /source:\s*input\.source\s*\|\|\s*"other"/);
    assert.match(slice, /source:\s*input\.source\.trim\(\)/);
    const repo = readFileSync(resolve("lib/leads/repository.ts"), "utf8");
    assert.match(repo, /source:\s*input\.source\.trim\(\)\s*\|\|\s*null/);
  });

  it("preserves explicit other and leaves blank unknown", () => {
    assert.deepEqual(resolveLeadSourceKey("other"), { key: "other", originalLabel: null });
    assert.deepEqual(resolveLeadSourceKey("Other"), { key: "other", originalLabel: null });
    assert.deepEqual(resolveLeadSourceKey(""), { key: "", originalLabel: null });
    assert.deepEqual(resolveLeadSourceKey("   "), { key: "", originalLabel: null });
    assert.deepEqual(resolveLeadSourceKey(null), { key: "", originalLabel: null });
  });

  it("reports TikTok and ChatGPT / AI with stable labels", () => {
    assert.equal(reportingSourceDisplayLabel("tiktok"), "TikTok");
    assert.equal(reportingSourceDisplayLabel("chatgpt_ai"), "ChatGPT / AI");
    assert.equal(reportingSourceDisplayLabel("referral"), "Referral");
  });
});
