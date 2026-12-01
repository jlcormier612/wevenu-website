/**
 * Disposable Sandbox fixture for EO approval pricing retest (PR correction).
 * Does NOT touch Avery HTC Review Space Only evidence.
 *
 * Creates: included chairs, $160 Extra Setup Hour, Ceremony+Reception choices
 * with Buffet Dinner @ $72/person, guest_count 25. No approval / invoice / payment.
 * Notification-safe (.invalid email). Silent share (no outbound email) so /order
 * link is ready; independent reviewer still verifies selection + approval after deploy.
 *
 * Run: npx tsx scripts/qa/eo-approve-pricing-retest-fixture.mts
 */
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";

config({ path: join("/tmp/htc-pr240-corrections", ".env.local"), quiet: true });

const FANCY = "a415ac52-cd74-42a6-8df7-7a8f6e71d080";
const TEMPLATE_ID = "d73d9734-98d9-46a0-b54b-dccadb036150"; // Ceremony + Reception
const CHAIR_OFFERING = "fd9e5b54-bb95-4bf9-989c-947784cdcff1";
const SETUP_OFFERING = "8a82812c-7bec-4e96-bd42-173cb4362de1";
const SPACE_ID = "8982b7e5-8122-42f1-a56b-7eaf7920d968"; // same Fancy space Avery uses
const AVERY_EVIDENCE_EVENT = "c7e03738-8a62-435e-854e-86c3273834a3";
const APP = "https://app.sandbox.hellotocheers.com";

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
);

const stamp = Date.now().toString(36).slice(-6);
const outDir = join("/tmp/htc-pr240-corrections", "tmp", "eo-approve-pricing");
mkdirSync(outDir, { recursive: true });

function fail(msg: string): never {
  console.error(JSON.stringify({ ok: false, error: msg }));
  process.exit(1);
}

async function main() {
  // Hard guard: never mutate Avery evidence event.
  const { data: avery } = await admin
    .from("events")
    .select("id, name")
    .eq("id", AVERY_EVIDENCE_EVENT)
    .maybeSingle();
  if (!avery) fail("Avery evidence event missing — aborting fixture create");

  const { data: templateDef } = await admin
    .from("client_choices")
    .select("definition")
    .eq("id", "106b063a-61b4-4846-aa2d-ba4e3bbd55cc")
    .maybeSingle<{ definition: Record<string, unknown> }>();
  if (!templateDef?.definition) fail("Could not read Avery choices definition as template snapshot");

  const { data: client, error: cErr } = await admin
    .from("clients")
    .insert({
      venue_id: FANCY,
      first_name: "Riley",
      last_name: `PricingRetest${stamp}`,
      email: `riley.pricing-retest-${stamp}@example.invalid`,
      partner_first_name: null,
      partner_last_name: null,
      status: "confirmed",
    })
    .select("id, first_name, last_name, email")
    .single();
  if (cErr || !client) fail(`client: ${cErr?.message}`);

  const { data: event, error: eErr } = await admin
    .from("events")
    .insert({
      venue_id: FANCY,
      client_id: client.id,
      space_id: SPACE_ID,
      name: `Riley EO Pricing Retest ${stamp}`,
      event_date: "2028-11-12",
      start_time: "10:00:00",
      end_time: "14:00:00",
      event_type: "social_event",
      status: "confirmed",
      guest_count: 25,
      guaranteed_guest_count: null,
    })
    .select("id, name, guest_count")
    .single();
  if (eErr || !event) fail(`event: ${eErr?.message}`);

  const reviewToken = randomBytes(32).toString("hex");
  const { data: eo, error: eoErr } = await admin
    .from("event_orders")
    .insert({
      venue_id: FANCY,
      event_id: event.id,
      status: "open",
      revision: 1,
      template_id: TEMPLATE_ID,
      review_token: reviewToken,
    })
    .select("id, review_token, revision")
    .single();
  if (eoErr || !eo) fail(`event_order: ${eoErr?.message}`);

  const sectionNames = ["Ceremony", "Catering", "Bar and beverages", "Rentals", "Services"];
  const sectionIds: string[] = [];
  for (let i = 0; i < sectionNames.length; i++) {
    const { data: sec, error } = await admin
      .from("event_order_sections")
      .insert({
        venue_id: FANCY,
        event_order_id: eo.id,
        name: sectionNames[i],
        sort_order: i,
      })
      .select("id")
      .single();
    if (error || !sec) fail(`section ${sectionNames[i]}: ${error?.message}`);
    sectionIds.push(sec.id);
  }
  const rentalsSection = sectionIds[3]!;
  const ceremonySection = sectionIds[0]!;
  const servicesSection = sectionIds[4]!;

  // Included coordination lines (package-style context) + chairs + setup.
  const linesToInsert = [
    {
      section_id: ceremonySection,
      provenance: "custom",
      description: "Ceremony Coordination",
      quantity: 1,
      unit: null,
      unit_price: 500,
      amount: 500,
      is_included: true,
      offering_id: null,
      notes: "Flat",
      sort_order: 0,
    },
    {
      section_id: servicesSection,
      provenance: "custom",
      description: "Day-of Coordination",
      quantity: 1,
      unit: null,
      unit_price: 1200,
      amount: 1200,
      is_included: true,
      offering_id: null,
      notes: "Flat",
      sort_order: 1,
    },
    {
      section_id: rentalsSection,
      provenance: "offering",
      description: "Acceptance 240 Chair Rental",
      quantity: 12,
      unit: "each",
      unit_price: 0,
      amount: 0,
      is_included: true,
      offering_id: CHAIR_OFFERING,
      notes: null,
      sort_order: 2,
    },
    {
      section_id: servicesSection,
      provenance: "offering",
      description: "Acceptance 240 Extra Setup Hour",
      quantity: 2,
      unit: "hour",
      unit_price: 80,
      amount: 160,
      is_included: false,
      offering_id: SETUP_OFFERING,
      notes: null,
      sort_order: 3,
    },
  ];

  const insertedLines: Array<Record<string, unknown>> = [];
  for (const line of linesToInsert) {
    const { data, error } = await admin
      .from("event_order_lines")
      .insert({
        venue_id: FANCY,
        event_order_id: eo.id,
        ...line,
      })
      .select(
        "id, section_id, description, quantity, unit, unit_price, amount, is_included, notes, sort_order",
      )
      .single();
    if (error || !data) fail(`line ${line.description}: ${error?.message}`);
    insertedLines.push(data);
  }

  const accessKey = createHash("sha256").update(`pricing-retest-${stamp}`).digest("hex").slice(0, 32);
  const { data: choices, error: chErr } = await admin
    .from("client_choices")
    .insert({
      venue_id: FANCY,
      event_id: event.id,
      client_id: client.id,
      event_order_template_id: TEMPLATE_ID,
      template_id: null,
      name: "Ceremony + Reception",
      status: "sent",
      sent_at: new Date().toISOString(),
      definition: templateDef.definition,
      answers: {},
      access_key: accessKey,
    })
    .select("id, status, access_key")
    .single();
  if (chErr || !choices) fail(`choices: ${chErr?.message}`);

  // Confirm Buffet Dinner $72 option exists in frozen definition.
  const options = (templateDef.definition as { options?: Array<{ label: string; unitPrice: number | null }> })
    .options ?? [];
  const buffet = options.find((o) => o.label === "Buffet Dinner" && o.unitPrice === 72);
  if (!buffet) fail("Buffet Dinner $72 option missing from definition snapshot");

  const { error: finErr } = await admin
    .from("event_orders")
    .update({ status: "finalized", revision: 1 })
    .eq("id", eo.id)
    .eq("venue_id", FANCY);
  if (finErr) fail(`finalize: ${finErr.message}`);

  const payload = {
    sections: sectionNames.map((name, i) => ({
      id: sectionIds[i],
      name,
      sortOrder: i,
    })),
    lines: insertedLines.map((l) => ({
      id: l.id,
      sectionId: l.section_id,
      description: l.description,
      quantity: l.quantity,
      unit: l.unit,
      unitPrice: l.unit_price,
      amount: l.amount,
      isIncluded: l.is_included,
      notes: l.notes,
      sortOrder: l.sort_order,
    })),
  };

  const { error: snapErr } = await admin.from("event_order_share_snapshots").insert({
    venue_id: FANCY,
    event_order_id: eo.id,
    revision: 1,
    payload,
  });
  if (snapErr) fail(`snapshot: ${snapErr.message}`);

  const sharedAt = new Date().toISOString();
  const { error: shareErr } = await admin
    .from("event_orders")
    .update({ shared_at: sharedAt, client_agreed_at: null, client_agreed_revision: null })
    .eq("id", eo.id)
    .eq("venue_id", FANCY);
  if (shareErr) fail(`share mark: ${shareErr.message}`);

  // Verify no invoices / payments.
  const { data: inv } = await admin.from("invoices").select("id").eq("event_order_id", eo.id);
  if (inv && inv.length > 0) fail("unexpected invoice on fresh fixture");

  const orderUrl = `${APP}/order/${reviewToken}`;
  const eventUrl = `${APP}/events/${event.id}?tab=event-order`;
  const report = {
    ok: true,
    purpose: "Independent retest fixture — EO approval pricing correction",
    preservedEvidence: {
      eventId: AVERY_EVIDENCE_EVENT,
      name: avery.name,
      note: "Untouched",
    },
    fixture: {
      stamp,
      venueId: FANCY,
      clientId: client.id,
      clientName: `${client.first_name} ${client.last_name}`,
      clientEmail: client.email,
      eventId: event.id,
      eventName: event.name,
      guestCount: event.guest_count,
      eventOrderId: eo.id,
      reviewToken,
      orderUrl,
      eventUrl,
      choicesId: choices.id,
      choicesStatus: choices.status,
      lines: {
        includedChairs: "Acceptance 240 Chair Rental ×12 @ $0 included",
        additionalSetup: "Acceptance 240 Extra Setup Hour ×2 @ $80 = $160",
        selectableDinner: "Buffet Dinner — $72 per person (25 guests → $1,800 when selected)",
        expectedTotalAfterBuffetSelect: 1960,
      },
      approval: null,
      invoice: null,
      payment: null,
      notificationSafe: true,
      emailSent: false,
      note:
        "Silent share snapshot written (no email). Reviewer selects Buffet Dinner, confirms $1,960, approves, then invoices once.",
    },
  };

  const outPath = join(outDir, `retest-fixture-${stamp}.json`);
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log(`\nWrote ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
