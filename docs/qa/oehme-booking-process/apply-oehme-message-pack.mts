/**
 * Apply Oehme booking message pack to a venue (Sandbox dry-run or Prod Oehme).
 *
 * Usage:
 *   set -a && source /path/to/.env.local && set +a
 *   npx tsx docs/qa/oehme-booking-process/apply-oehme-message-pack.mts \
 *     --venue-id <uuid> [--with-pipeline] [--dry-run]
 *
 * Never activates automations. Never enrolls leads. Idempotent on template/automation names.
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

type PackTemplate = {
  name: string;
  category: string;
  emailSubject: string;
  emailBody: string;
};

type PackAutomation = {
  name: string;
  status: "paused" | "active";
  triggerType: string | null;
  triggerStage: string | null;
  updatePipelineOnEnroll: boolean;
  steps: { templateName: string; channel: string; offsetDays: number }[];
};

type Pack = {
  templates: PackTemplate[];
  automations: PackAutomation[];
};

const args = process.argv.slice(2);
function flag(name: string): string | null {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] ?? null : null;
}
const venueId = flag("--venue-id");
const withPipeline = args.includes("--with-pipeline");
const dryRun = args.includes("--dry-run");

if (!venueId) {
  console.error("Missing --venue-id");
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Need NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}

const admin = createClient(url, key, { auth: { persistSession: false } });
const pack = JSON.parse(
  readFileSync(resolve("docs/qa/oehme-booking-process/oehme-message-pack.json"), "utf8"),
) as Pack;

const DEFAULT_COLOR = "#B9D1C2";

async function ensureTemplates(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const { data: existing, error } = await admin
    .from("message_templates")
    .select("id, name, email_subject, email_body")
    .eq("venue_id", venueId!)
    .eq("is_archived", false);
  if (error) throw error;

  for (const t of pack.templates) {
    const hit = (existing ?? []).find((r) => r.name === t.name);
    if (hit) {
      if (!dryRun) {
        const { error: upErr } = await admin
          .from("message_templates")
          .update({
            category: t.category,
            email_subject: t.emailSubject,
            email_body: t.emailBody,
            sms_body: null,
          })
          .eq("id", hit.id)
          .eq("venue_id", venueId!);
        if (upErr) throw upErr;
      }
      map.set(t.name, hit.id);
      console.log(`template update: ${t.name}`);
      continue;
    }
    if (dryRun) {
      console.log(`template create (dry-run): ${t.name}`);
      map.set(t.name, `dry-${t.name}`);
      continue;
    }
    const { data: inserted, error: insErr } = await admin
      .from("message_templates")
      .insert({
        venue_id: venueId!,
        name: t.name,
        category: t.category,
        email_subject: t.emailSubject,
        email_body: t.emailBody,
        sms_body: null,
      })
      .select("id")
      .single();
    if (insErr) throw insErr;
    map.set(t.name, inserted!.id);
    console.log(`template create: ${t.name}`);
  }
  return map;
}

async function ensureAutomations(templateIds: Map<string, string>) {
  const { data: existing, error } = await admin
    .from("message_sequences")
    .select("id, name")
    .eq("venue_id", venueId!);
  if (error) throw error;

  for (const auto of pack.automations) {
    const hit = (existing ?? []).find((r) => r.name === auto.name);
    if (hit) {
      if (!dryRun && auto.exitOnStageChange === true) {
        const { error: flagErr } = await admin
          .from("message_sequences")
          .update({ exit_on_stage_change: true })
          .eq("id", hit.id)
          .eq("venue_id", venueId!);
        if (flagErr) throw flagErr;
        console.log(`automation exists (exit_on_stage_change=true): ${auto.name} (${hit.id})`);
      } else {
        console.log(`automation exists (left paused as-is): ${auto.name} (${hit.id})`);
      }
      continue;
    }
    if (dryRun) {
      console.log(`automation create (dry-run): ${auto.name}`);
      continue;
    }
    const { data: seq, error: seqErr } = await admin
      .from("message_sequences")
      .insert({
        venue_id: venueId!,
        name: auto.name,
        status: "paused",
        trigger_type: auto.triggerType,
        trigger_stage: auto.triggerType === "lead_stage_changed" ? auto.triggerStage : null,
        update_pipeline_on_enroll: auto.updatePipelineOnEnroll === true,
        exit_on_stage_change: auto.exitOnStageChange === true,
      })
      .select("id")
      .single();
    if (seqErr) throw seqErr;

    const steps = auto.steps.map((s, i) => {
      const templateId = templateIds.get(s.templateName);
      if (!templateId) throw new Error(`Missing template ${s.templateName}`);
      return {
        venue_id: venueId!,
        sequence_id: seq!.id,
        template_id: templateId,
        channel: s.channel,
        sort_order: i,
        offset_days: s.offsetDays,
      };
    });
    const { error: stepErr } = await admin.from("sequence_steps").insert(steps);
    if (stepErr) throw stepErr;
    console.log(`automation create paused: ${auto.name} (${seq!.id}) steps=${steps.length}`);
  }
}

/** Oehme-shaped dry-run pipeline on Sandbox Fancy (optional). */
async function ensureDryRunPipeline() {
  const name = "Oehme Booking (Sandbox dry-run)";
  const { data: existing } = await admin
    .from("pipeline_templates")
    .select("id, is_active")
    .eq("venue_id", venueId!)
    .eq("name", name)
    .maybeSingle();

  let templateId = existing?.id as string | undefined;
  if (!templateId) {
    if (dryRun) {
      console.log(`pipeline create (dry-run): ${name}`);
      return;
    }
    const { data: created, error } = await admin
      .from("pipeline_templates")
      .insert({
        venue_id: venueId!,
        name,
        description: "Dry-run mirror of Oehme Booking Pipeline + Requested Date intent. Keep paused automations; switch active only for founder test.",
        is_active: false,
      })
      .select("id")
      .single();
    if (error) throw error;
    templateId = created!.id;
    console.log(`pipeline create inactive: ${name}`);
  } else {
    console.log(`pipeline exists: ${name} active=${existing?.is_active}`);
  }

  const stages = [
    { name: "Inquiry Submitted", canonical_stage: "inquiry", sort_order: 0, probability: 10 },
    { name: "Tour Requested", canonical_stage: "tour", sort_order: 1, probability: 25 },
    { name: "Tour Confirmed", canonical_stage: "tour", sort_order: 2, probability: 35 },
    { name: "Toured", canonical_stage: "tour", sort_order: 3, probability: 50 },
    { name: "Requested Date", canonical_stage: "decision", sort_order: 4, probability: 55 },
    { name: "Requested Date Submitted (For Approval)", canonical_stage: "decision", sort_order: 5, probability: 60 },
    { name: "Send Rental Agreement", canonical_stage: "proposal", sort_order: 6, probability: 70 },
    { name: "Rental Agreement Signed/Booking Retainer Invoice Sent", canonical_stage: "proposal", sort_order: 7, probability: 85 },
    { name: "Booking Retainer PAID", canonical_stage: "booked", sort_order: 8, probability: 95 },
    { name: "CANCELLED", canonical_stage: "cancelled", sort_order: 9, probability: 0 },
    { name: "Lost/Booked Elsewhere", canonical_stage: "lost", sort_order: 10, probability: 0 },
    { name: "Lost/Spam/Outsourcing", canonical_stage: "lost", sort_order: 11, probability: 0 },
  ];

  const { data: have } = await admin
    .from("pipeline_stages")
    .select("id, name")
    .eq("pipeline_template_id", templateId);
  const haveNames = new Set((have ?? []).map((s) => s.name));

  for (const s of stages) {
    if (haveNames.has(s.name)) continue;
    if (dryRun) {
      console.log(`stage create (dry-run): ${s.name}`);
      continue;
    }
    const { error } = await admin.from("pipeline_stages").insert({
      venue_id: venueId!,
      pipeline_template_id: templateId,
      name: s.name,
      color: DEFAULT_COLOR,
      sort_order: s.sort_order,
      canonical_stage: s.canonical_stage,
      probability: s.probability,
    });
    if (error) throw error;
    console.log(`stage create: ${s.name}`);
  }
}

async function main() {
  const { data: venue, error: vErr } = await admin.from("venues").select("id, name").eq("id", venueId!).maybeSingle();
  if (vErr) throw vErr;
  if (!venue) throw new Error(`Venue not found: ${venueId}`);
  console.log(`Applying pack to ${venue.name} (${venue.id}) dryRun=${dryRun} withPipeline=${withPipeline}`);

  const templateIds = await ensureTemplates();
  await ensureAutomations(templateIds);
  if (withPipeline) await ensureDryRunPipeline();
  console.log("Done. Automations remain paused. No leads enrolled.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
