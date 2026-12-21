import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  STANDARD_PIPELINE_COLORS,
  STANDARD_PIPELINE_NAME,
  STANDARD_PIPELINE_PROBABILITIES,
  STANDARD_PIPELINE_STAGE_NAMES,
  STANDARD_PIPELINE_STAGES,
} from "@/lib/pipeline-templates/standard";
import { PIPELINE_STAGE_COLORS } from "@/lib/pipeline-templates/constants";
import { STANDARD_SALES_PIPELINE_NAME } from "@/lib/leads/sales-stages";

describe("Standard pipeline baseline", () => {
  it("locks the product stage names and order to the lead-list categories", () => {
    assert.equal(STANDARD_PIPELINE_NAME, "Standard");
    assert.equal(STANDARD_SALES_PIPELINE_NAME, "Standard");
    assert.deepEqual(STANDARD_PIPELINE_STAGE_NAMES, [
      "New Inquiry",
      "In Follow-Up",
      "Tour Scheduled",
      "Tour Completed",
      "Proposal Sent",
      "Booked",
      "Lost",
    ]);
    assert.equal(STANDARD_PIPELINE_STAGES.length, 7);
  });

  it("locks reporting categories", () => {
    assert.deepEqual(
      STANDARD_PIPELINE_STAGES.map((s) => s.canonicalStage),
      ["inquiry", "decision", "tour", "tour", "proposal", "booked", "lost"],
    );
  });

  it("locks probabilities to the list-matching Standard", () => {
    assert.deepEqual(STANDARD_PIPELINE_PROBABILITIES, [10, 20, 50, 55, 60, 95, 0]);
    assert.doesNotMatch(
      JSON.stringify(STANDARD_PIPELINE_PROBABILITIES),
      /25|90|100|,40|,75|,85|,70/,
    );
  });

  it("locks palette swatches to the list-matching Standard", () => {
    assert.deepEqual(STANDARD_PIPELINE_COLORS, [
      PIPELINE_STAGE_COLORS[2].value, // Soft Sage — New Inquiry
      PIPELINE_STAGE_COLORS[1].value, // Forest Sage — In Follow-Up
      PIPELINE_STAGE_COLORS[2].value, // Soft Sage — Tour Scheduled
      PIPELINE_STAGE_COLORS[1].value, // Forest Sage — Tour Completed
      PIPELINE_STAGE_COLORS[4].value, // Linen — Proposal Sent
      PIPELINE_STAGE_COLORS[0].value, // Heritage Sage — Booked
      PIPELINE_STAGE_COLORS[5].value, // Dusty Rose — Lost
    ]);
    assert.deepEqual(STANDARD_PIPELINE_COLORS, [
      "#B9D1C2",
      "#4F5F4F",
      "#B9D1C2",
      "#4F5F4F",
      "#DED6CA",
      "#5D6F5D",
      "#D8A7AA",
    ]);
  });

  it("makes New Inquiry the initial stage", () => {
    assert.equal(STANDARD_PIPELINE_STAGES[0].name, "New Inquiry");
    assert.equal(STANDARD_PIPELINE_STAGES[0].probability, 10);
    assert.equal(STANDARD_PIPELINE_STAGES[0].canonicalStage, "inquiry");
  });

  it("labels Leads Customize Pipeline (not Pipeline Templates)", () => {
    const leads = readFileSync(resolve("app/(app)/leads/page.tsx"), "utf8");
    const board = readFileSync(resolve("app/(app)/leads/pipeline/page.tsx"), "utf8");
    assert.match(leads, /Customize Pipeline/);
    assert.match(board, /Customize Pipeline/);
    assert.doesNotMatch(leads, />Pipeline Templates</);
    assert.doesNotMatch(board, />Pipeline Templates</);
  });

  it("Leads List uses sales stages; Board reads the active venue template", () => {
    const leads = readFileSync(resolve("app/(app)/leads/page.tsx"), "utf8");
    const board = readFileSync(resolve("app/(app)/leads/pipeline/page.tsx"), "utf8");
    assert.doesNotMatch(leads, /getActiveTemplate/);
    assert.match(board, /getActiveTemplate/);
    assert.match(board, /activeTemplate\?\.stages/);
    assert.match(leads, /ensureStandardSalesPipelineForCurrentVenue/);
    assert.match(leads, /after\(/);
    assert.doesNotMatch(leads, /await ensureStandardSalesPipelineForCurrentVenue/);
    assert.match(board, /ensureStandardSalesPipelineForCurrentVenue/);
    assert.match(board, /await ensureStandardSalesPipelineForCurrentVenue/);
  });

  it("Customize Pipeline stays venue-scoped (no cross-venue overwrite)", () => {
    const repo = readFileSync(resolve("lib/pipeline-templates/repository.ts"), "utf8");
    assert.match(repo, /\.eq\("venue_id", venueId\)/);
    assert.match(repo, /is_active/);
    const form = readFileSync(resolve("components/settings/pipeline-template-form.tsx"), "utf8");
    // Color/probability persist on save but stay hidden until wired into board/metrics.
    assert.match(form, /SHOW_STAGE_COLOR_AND_PROBABILITY = false/);
    assert.match(form, /PIPELINE_STAGE_COLORS/);
    assert.match(form, /DEFAULT_STAGE_COLOR/);
  });

  it("SQL seed uses the locked probabilities and colors (no older seed)", () => {
    const migration = readFileSync(
      resolve("supabase/migrations/20270424030000_standard_pipeline_matches_lead_list.sql"),
      "utf8",
    );
    const starters = readFileSync(resolve("lib/provisioning/starters.ts"), "utf8");
    assert.match(migration, /_standard_pipeline_insert_stages/);
    assert.match(migration, /'Tour Completed',\s+'#4F5F4F', 3, 'tour',\s+55/);
    assert.match(migration, /'In Follow-Up',\s+'#4F5F4F', 1, 'decision', 20/);
    assert.match(migration, /'Proposal Sent',\s+'#DED6CA', 4, 'proposal', 60/);
    assert.match(migration, /probability = 10 and color = '#B9D1C2'/);
    assert.match(migration, /probability = 20 and color = '#4F5F4F'/);
    assert.match(migration, /probability = 55 and color = '#4F5F4F'/);
    assert.match(migration, /probability = 60 and color = '#DED6CA'/);
    assert.match(migration, /probability = 95 and color = '#5D6F5D'/);
    assert.match(migration, /'#D8A7AA', 6, 'lost',\s+0\)/);
    const insertStages = migration.slice(
      migration.indexOf("function public._standard_pipeline_insert_stages"),
      migration.indexOf("function public._standard_pipeline_is_canonical"),
    );
    assert.doesNotMatch(insertStages, /'In Workflow'/);
    assert.doesNotMatch(insertStages, /'Custom Proposal'/);
    assert.doesNotMatch(insertStages, /'Contract Sent'/);
    const needsSeed = migration.slice(
      migration.indexOf("v_needs_seed"),
      migration.indexOf("if not coalesce(v_needs_seed"),
    );
    assert.doesNotMatch(needsSeed, /Proposal Sent/);
    assert.match(migration, /_standard_pipeline_is_prior_product_seed/);
    assert.match(migration, /sort_order = 3 and name = 'Tour Completed'/);
    assert.match(migration, /sort_order = 1 and name = 'In Workflow'/);
    assert.doesNotMatch(migration, /reset_venue_to_standard_pipeline\(v_id\)/);
    const priorFingerprints = readFileSync(
      resolve("supabase/migrations/20261403700000_standard_pipeline_prior_seed_fingerprints.sql"),
      "utf8",
    );
    assert.match(priorFingerprints, /name = 'New Inquiry' and probability = 20/);
    assert.match(priorFingerprints, /name = 'Tour Scheduled' and probability = 40/);
    assert.match(priorFingerprints, /name = 'Booked' and probability = 90/);
    assert.match(priorFingerprints, /name = 'In Workflow' and probability = 25/);
    assert.match(starters, /key: "standard_pipeline"/);
    assert.match(starters, /ensure_standard_sales_pipeline/);
  });

  it("venue create trigger and reset still provision Standard", () => {
    const baseline = readFileSync(
      resolve("supabase/migrations/20261403400000_standard_pipeline_baseline.sql"),
      "utf8",
    );
    const locked = readFileSync(
      resolve("supabase/migrations/20270424030000_standard_pipeline_matches_lead_list.sql"),
      "utf8",
    );
    assert.match(baseline, /venues_seed_standard_sales_pipeline/);
    assert.match(baseline, /after insert on public\.venues/);
    assert.match(locked, /reset_venue_to_standard_pipeline/);
    assert.match(locked, /perform public\.ensure_standard_sales_pipeline/);
    // ensure leaves intentional customs alone (only upgrades prior product seeds)
    assert.match(locked, /_standard_pipeline_is_canonical/);
    assert.match(locked, /_standard_pipeline_is_prior_product_seed/);
    assert.match(locked, /if coalesce\(v_standard_is_active, false\) then/);
    assert.match(locked, /when 'outreach_sent' then 0/);
    assert.match(locked, /when 'enrolled_in_sequence' then 1/);
    assert.match(locked, /when 'proposal_sent' then 4/);
    const tourCompleted = readFileSync(
      resolve("supabase/migrations/20270424010000_tour_completed_sales_stage.sql"),
      "utf8",
    );
    assert.match(tourCompleted, /if coalesce\(v_standard_is_active, false\) then/);
  });
});
