/**
 * Payment-reminder processor proof — Jen's Fancy Venue disposable fixtures only.
 *
 * Scoped processReminders / processObligationReminders. Never calls the
 * unscoped /api/notifications/process endpoint (that would touch Willow Grove).
 * Recipients: @mail.hellotocheers.test only.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { randomUUID } from "node:crypto";

import { processReminders } from "../../lib/notifications/engine.ts";
import { processObligationReminders } from "../../lib/notifications/obligation-engine.ts";
import { sendNowFeedback } from "../../lib/notifications/send-now-feedback.ts";
import { refuseProtectedVenueHardcodes } from "@/lib/qa/protected-venues";

config({ path: "/Users/jensmac/Developer/wevenu-website/.env.local", quiet: true });
config({ path: ".env.local", quiet: true });

const OUT_REPO = "docs/qa/payment-reminder-processor";
const OUT_DESKTOP = join(process.env.HOME!, "Desktop/HTC-PAYMENT-REMINDERS");
const FANCY = "a415ac52-cd74-42a6-8df7-7a8f6e71d080";
const WILLOW = "31f38b79-eb99-4ebc-81bc-af85767b42aa";
refuseProtectedVenueHardcodes({
  venueIds: [FANCY],
  purpose: "scripts/qa/payment-reminder-processor-verify.mts",
});

const FANCY_BARN = "3b36ec69-b17d-4351-8186-68d96dd6dfe7";
const STAMP = String(Date.now()).slice(-8);
const CLIENT_EMAIL = `pay-rem-${STAMP}@mail.hellotocheers.test`;

type Check = { name: string; pass: boolean; detail: string };
const checks: Check[] = [];
function record(name: string, pass: boolean, detail: string) {
  checks.push({ name, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${name} — ${detail}`);
}

const out: Record<string, unknown> = {
  ok: true,
  stamp: STAMP,
  clientEmail: CLIENT_EMAIL,
  venue: "Jen's Fancy Venue",
  willowGrove: {},
  ownership: {},
  overdueSend: {},
  duplicate: {},
  skipPaid: {},
  skipCancelled: {},
  deferred: {},
  tour: {},
  contract: {},
  sendNow: {},
  checks: [] as Check[],
};

function secretValue(valueFrom: string): string {
  const m = valueFrom.match(
    /^(arn:aws:secretsmanager:[^:]+:[^:]+:secret:[^:]+)(?::([^:]*))?(?::([^:]*))?(?::([^:]*))?$/,
  );
  if (!m) throw new Error("unrecognized secretsmanager valueFrom");
  const raw = execSync(
    `aws secretsmanager get-secret-value --secret-id ${JSON.stringify(m[1]!)} --query SecretString --output text`,
    { encoding: "utf8" },
  ).trim();
  if (raw.startsWith("{")) {
    const parsed = JSON.parse(raw) as Record<string, string>;
    const jsonKey = m[2] && m[2].length > 0 ? m[2] : "value";
    return parsed[jsonKey] ?? parsed.value ?? parsed.RESEND_API_KEY!;
  }
  return raw;
}

type ResendEmail = {
  id?: string;
  to?: string[];
  subject?: string;
  last_event?: string;
};

async function getResendEmail(apiKey: string, id: string): Promise<ResendEmail | null> {
  const res = await fetch(`https://api.resend.com/emails/${id}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) return null;
  return (await res.json()) as ResendEmail;
}

async function waitResendEvent(apiKey: string, id: string, maxMs = 12000) {
  const start = Date.now();
  let last: ResendEmail | null = null;
  while (Date.now() - start < maxMs) {
    last = await getResendEmail(apiKey, id);
    if (last?.last_event && last.last_event !== "sent") return last;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return last;
}

const created = {
  leadId: null as string | null,
  clientId: null as string | null,
  eventId: null as string | null,
  invoiceId: null as string | null,
  scheduleId: null as string | null,
  overdueLineId: null as string | null,
  paidLineId: null as string | null,
  cancelledLineId: null as string | null,
  contractId: null as string | null,
  tourId: null as string | null,
  overdueRemId: null as string | null,
  paidRemId: null as string | null,
  cancelledRemId: null as string | null,
  deferredRemId: null as string | null,
  contractRemId: null as string | null,
  tourRemId: null as string | null,
};

async function reminderRow(
  admin: ReturnType<typeof createClient>,
  id: string,
) {
  const { data } = await admin
    .from("task_reminders")
    .select("id,status,sent_at,next_attempt_at,attempt_count,payment_line_item_id,contract_id,tour_appointment_id")
    .eq("id", id)
    .maybeSingle();
  return data;
}

async function snapshotWillow(admin: ReturnType<typeof createClient>) {
  const { data } = await admin
    .from("task_reminders")
    .select("id,status,next_attempt_at,reminder_type,attempt_count,scheduled_for,sent_at,payment_line_item_id")
    .eq("venue_id", WILLOW)
    .not("payment_line_item_id", "is", null)
    .eq("status", "pending")
    .order("scheduled_for");
  return data ?? [];
}

async function cleanup(admin: ReturnType<typeof createClient>) {
  const remIds = [
    created.overdueRemId,
    created.paidRemId,
    created.cancelledRemId,
    created.deferredRemId,
    created.contractRemId,
    created.tourRemId,
  ].filter(Boolean) as string[];
  if (remIds.length) await admin.from("task_reminders").delete().in("id", remIds);
  if (created.overdueLineId) {
    await admin.from("task_reminders").delete().eq("payment_line_item_id", created.overdueLineId);
  }
  if (created.tourId) await admin.from("tour_appointments").delete().eq("id", created.tourId);
  if (created.contractId) await admin.from("contracts").delete().eq("id", created.contractId);
  if (created.scheduleId) {
    await admin.from("payment_line_items").delete().eq("schedule_id", created.scheduleId);
    await admin.from("payment_schedules").delete().eq("id", created.scheduleId);
  }
  if (created.invoiceId) {
    await admin.from("invoice_line_items").delete().eq("invoice_id", created.invoiceId);
    await admin.from("invoices").delete().eq("id", created.invoiceId);
  }
  if (created.eventId) {
    await admin.from("event_setup_states").delete().eq("event_id", created.eventId);
    await admin.from("events").delete().eq("id", created.eventId);
  }
  if (created.clientId) await admin.from("clients").delete().eq("id", created.clientId);
  if (created.leadId) await admin.from("leads").delete().eq("id", created.leadId);
}

async function main() {
  mkdirSync(OUT_REPO, { recursive: true });
  mkdirSync(OUT_DESKTOP, { recursive: true });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  if (!url.includes("wvpsldwwjqdannqasrdf")) throw new Error("refusing non-sandbox");
  if ((process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").includes("eovxuojwmqqufactxtqq")) {
    throw new Error("refusing Production project");
  }

  const taskArn = execSync(
    "aws ecs list-tasks --cluster htc-sandbox --service-name htc-sandbox-venue-app --desired-status RUNNING --query 'taskArns[0]' --output text",
    { encoding: "utf8" },
  ).trim();
  const task = JSON.parse(
    execSync(
      `aws ecs describe-tasks --cluster htc-sandbox --tasks ${taskArn} --query 'tasks[0].{image:containers[0].image,td:taskDefinitionArn}' --output json`,
      { encoding: "utf8" },
    ),
  );
  out.servingImage = task.image;

  const tdEnv = JSON.parse(
    execSync(
      `aws ecs describe-task-definition --task-definition ${task.td} --query 'taskDefinition.containerDefinitions[0].environment[?name==\`FROM_EMAIL\` || name==\`RESEND_INBOUND_ADDRESS\` || name==\`COMMUNICATION_MODE\` || name==\`NEXT_PUBLIC_APP_URL\`].[name,value]' --output json`,
      { encoding: "utf8" },
    ),
  ) as string[][];
  const envMap = Object.fromEntries(tdEnv);
  const fromEmail = envMap.FROM_EMAIL ?? "Hello to Cheers <onboarding@resend.dev>";
  const inboundAddress = envMap.RESEND_INBOUND_ADDRESS ?? "inbox@replies.hellotocheers.com";
  const secretArns = JSON.parse(
    execSync(
      `aws ecs describe-task-definition --task-definition ${task.td} --query 'taskDefinition.containerDefinitions[0].secrets[?name==\`RESEND_API_KEY\`].[name,valueFrom]' --output json`,
      { encoding: "utf8" },
    ),
  ) as string[][];
  const apiKey = secretValue(secretArns.find((r) => r[0] === "RESEND_API_KEY")![1]!);
  process.env.RESEND_API_KEY = apiKey;
  process.env.FROM_EMAIL = fromEmail;
  process.env.RESEND_INBOUND_ADDRESS = inboundAddress;
  process.env.COMMUNICATION_MODE = "real";
  process.env.NEXT_PUBLIC_APP_URL =
    envMap.NEXT_PUBLIC_APP_URL ?? "https://app.sandbox.hellotocheers.com";
  out.communicationMode = "real";
  out.fromEmail = fromEmail;

  const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });

  const willowBefore = await snapshotWillow(admin);
  (out.willowGrove as Record<string, unknown>).before = willowBefore;
  record(
    "willow_grove_snapshot_before",
    willowBefore.length >= 0,
    `pending_payment_reminders=${willowBefore.length}`,
  );

  const eventDate = new Date(Date.UTC(2036, 8, 12 + (Number(STAMP) % 15)))
    .toISOString()
    .slice(0, 10);
  const duePast = new Date(Date.now() - 120_000).toISOString();
  const leaseFuture = new Date(Date.now() + 10 * 60_000).toISOString();

  try {
    const { data: lead, error: leadErr } = await admin
      .from("leads")
      .insert({
        venue_id: FANCY,
        first_name: "PayRem",
        last_name: `QA${STAMP}`,
        email: CLIENT_EMAIL,
        event_date: eventDate,
        event_type: "wedding",
        sales_stage: "new_inquiry",
        status: "active",
        source: "website",
        inquiry_message: `[qa] payment reminder processor ${STAMP}`,
        inquiry_message_origin: "venue",
      })
      .select("id")
      .single();
    if (leadErr) throw leadErr;
    created.leadId = lead.id;

    const { data: client, error: clientErr } = await admin
      .from("clients")
      .insert({
        venue_id: FANCY,
        lead_id: lead.id,
        first_name: "PayRem",
        last_name: `QA${STAMP}`,
        email: CLIENT_EMAIL,
        event_date: eventDate,
        event_type: "wedding",
        status: "booking",
      })
      .select("id")
      .single();
    if (clientErr) throw clientErr;
    created.clientId = client.id;

    const { data: relId, error: relErr } = await admin.rpc("find_or_create_relationship", {
      p_venue_id: FANCY,
      p_email: CLIENT_EMAIL,
      p_first_name: "PayRem",
      p_last_name: `QA${STAMP}`,
    });
    if (relErr || !relId) throw relErr ?? new Error("relationship");
    await admin.from("clients").update({ relationship_id: relId }).eq("id", client.id);
    await admin.from("leads").update({ relationship_id: relId }).eq("id", lead.id);

    const { data: booked, error: bookErr } = await admin.rpc("book_relationship", {
      p_venue_id: FANCY,
      p_client_id: client.id,
      p_space_id: FANCY_BARN,
      p_name: `PayRem ${STAMP}`,
      p_event_type: "wedding",
      p_event_date: eventDate,
    });
    if (bookErr || !booked?.ok) throw bookErr ?? new Error(booked?.message ?? "book failed");
    created.eventId = booked.event_id as string;
    await admin
      .from("events")
      .update({ exclude_from_business_reporting: true })
      .eq("id", created.eventId!);

    const { data: invoice, error: invErr } = await admin
      .from("invoices")
      .insert({
        venue_id: FANCY,
        client_id: client.id,
        event_id: created.eventId,
        invoice_number: `INV-PAYREM-${STAMP}`,
        display_name: `PayRem Invoice ${STAMP}`,
        status: "sent",
        subtotal: 1500,
        discount_amount: 0,
        tax_amount: 0,
        total: 1500,
        balance_due: 1500,
        issued_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (invErr) throw invErr;
    created.invoiceId = invoice.id;
    await admin.from("invoice_line_items").insert({
      venue_id: FANCY,
      invoice_id: invoice.id,
      description: "Balance",
      quantity: 1,
      unit_price: 1500,
      amount: 1500,
      type: "package",
      sort_order: 0,
    });

    const { data: schedule, error: schErr } = await admin
      .from("payment_schedules")
      .insert({
        venue_id: FANCY,
        client_id: client.id,
        event_id: created.eventId,
        invoice_id: invoice.id,
        title: `PayRem ${STAMP}`,
        total_amount: 1500,
        currency: "USD",
      })
      .select("id")
      .single();
    if (schErr) throw schErr;
    created.scheduleId = schedule.id;

    const { data: overdueLine, error: olErr } = await admin
      .from("payment_line_items")
      .insert({
        venue_id: FANCY,
        schedule_id: schedule.id,
        label: "Final balance",
        amount: 900,
        due_date: eventDate,
        status: "overdue",
        obligation_kind: "final",
        sort_order: 0,
      })
      .select("id")
      .single();
    if (olErr) throw olErr;
    created.overdueLineId = overdueLine.id;

    const { data: paidLine, error: plErr } = await admin
      .from("payment_line_items")
      .insert({
        venue_id: FANCY,
        schedule_id: schedule.id,
        label: "Deposit paid",
        amount: 300,
        due_date: eventDate,
        status: "paid",
        paid_amount: 300,
        obligation_kind: "deposit",
        sort_order: 1,
      })
      .select("id")
      .single();
    if (plErr) throw plErr;
    created.paidLineId = paidLine.id;

    const { data: cancelledLine, error: clErr } = await admin
      .from("payment_line_items")
      .insert({
        venue_id: FANCY,
        schedule_id: schedule.id,
        label: "Cancelled installment",
        amount: 300,
        due_date: eventDate,
        status: "cancelled",
        obligation_kind: "installment",
        sort_order: 2,
      })
      .select("id")
      .single();
    if (clErr) throw clErr;
    created.cancelledLineId = cancelledLine.id;

    created.overdueRemId = randomUUID();
    created.paidRemId = randomUUID();
    created.cancelledRemId = randomUUID();
    created.deferredRemId = randomUUID();
    await admin.from("task_reminders").insert([
      {
        id: created.overdueRemId,
        venue_id: FANCY,
        payment_line_item_id: overdueLine.id,
        reminder_type: "overdue",
        notify_role: "couple",
        status: "pending",
        scheduled_for: duePast,
        next_attempt_at: duePast,
      },
      {
        id: created.paidRemId,
        venue_id: FANCY,
        payment_line_item_id: paidLine.id,
        reminder_type: "overdue",
        notify_role: "couple",
        status: "pending",
        scheduled_for: duePast,
        next_attempt_at: duePast,
      },
      {
        id: created.cancelledRemId,
        venue_id: FANCY,
        payment_line_item_id: cancelledLine.id,
        reminder_type: "overdue",
        notify_role: "couple",
        status: "pending",
        scheduled_for: duePast,
        next_attempt_at: duePast,
      },
      {
        id: created.deferredRemId,
        venue_id: FANCY,
        payment_line_item_id: overdueLine.id,
        reminder_type: "overdue",
        notify_role: "couple",
        status: "pending",
        scheduled_for: duePast,
        next_attempt_at: leaseFuture,
      },
    ]);

    const { data: contract, error: cErr } = await admin
      .from("contracts")
      .insert({
        venue_id: FANCY,
        client_id: client.id,
        event_id: created.eventId,
        title: `PayRem Contract ${STAMP}`,
        content: `[qa] payment reminder processor contract ${STAMP}`,
        status: "sent",
        sign_token: randomUUID(),
        sent_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (cErr) throw cErr;
    created.contractId = contract.id;
    created.contractRemId = randomUUID();
    await admin.from("task_reminders").insert({
      id: created.contractRemId,
      venue_id: FANCY,
      contract_id: contract.id,
      reminder_type: "upcoming",
      notify_role: "couple",
      status: "pending",
      scheduled_for: duePast,
      next_attempt_at: duePast,
    });

    let tour: { id: string } | null = null;
    let lastTourErr: unknown = null;
    for (let i = 0; i < 8; i++) {
      const tourAt = new Date(
        Date.UTC(2042, i, 3 + (Number(STAMP) % 20), 14, (Number(STAMP) + i * 11) % 60, 0),
      ).toISOString();
      const inserted = await admin
        .from("tour_appointments")
        .insert({
          venue_id: FANCY,
          lead_id: lead.id,
          scheduled_at: tourAt,
          duration_minutes: 30,
          contact_name: `PayRem ${STAMP}`,
          contact_email: CLIENT_EMAIL,
          status: "scheduled",
        })
        .select("id")
        .single();
      if (!inserted.error && inserted.data) {
        tour = inserted.data;
        break;
      }
      lastTourErr = inserted.error;
    }
    if (!tour) throw lastTourErr ?? new Error("tour insert failed");
    created.tourId = tour.id;
    created.tourRemId = randomUUID();
    await admin.from("task_reminders").insert({
      id: created.tourRemId,
      venue_id: FANCY,
      tour_appointment_id: tour.id,
      reminder_type: "upcoming",
      notify_role: "couple",
      status: "pending",
      scheduled_for: duePast,
      next_attempt_at: duePast,
    });

    record(
      "fixtures_created",
      true,
      `overdue=${created.overdueRemId} paid=${created.paidRemId} cancelled=${created.cancelledRemId} deferred=${created.deferredRemId} contract=${created.contractRemId} tour=${created.tourRemId}`,
    );

    const overdueBeforeTask = await reminderRow(admin, created.overdueRemId!);
    const contractBeforeTask = await reminderRow(admin, created.contractRemId!);
    const taskPass = await processReminders({
      reminderIds: [
        created.overdueRemId!,
        created.paidRemId!,
        created.cancelledRemId!,
        created.deferredRemId!,
        created.contractRemId!,
        created.tourRemId!,
      ],
      venueId: FANCY,
    });
    (out.ownership as Record<string, unknown>).taskTourResult = taskPass;
    const overdueAfterTask = await reminderRow(admin, created.overdueRemId!);
    const contractAfterTask = await reminderRow(admin, created.contractRemId!);
    const tourAfterTask = await reminderRow(admin, created.tourRemId!);
    record(
      "task_processor_does_not_claim_payment",
      overdueAfterTask?.status === "pending" &&
        overdueAfterTask?.next_attempt_at === overdueBeforeTask?.next_attempt_at,
      `status=${overdueAfterTask?.status} next=${overdueAfterTask?.next_attempt_at}`,
    );
    record(
      "task_processor_does_not_claim_contract",
      contractAfterTask?.status === "pending" &&
        contractAfterTask?.next_attempt_at === contractBeforeTask?.next_attempt_at,
      `status=${contractAfterTask?.status} next=${contractAfterTask?.next_attempt_at}`,
    );
    record(
      "task_processor_sends_tour",
      taskPass.sent >= 1 && tourAfterTask?.status === "sent",
      `result=${JSON.stringify(taskPass)} tour=${tourAfterTask?.status}`,
    );

    const { data: tourLog } = await admin
      .from("notification_log")
      .select("provider_message_id,recipient_email,subject,source_type,status")
      .eq("source_id", created.tourRemId!)
      .order("sent_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    (out.tour as Record<string, unknown>).log = tourLog;
    if (tourLog?.provider_message_id) {
      const tourResend = await waitResendEvent(apiKey, tourLog.provider_message_id);
      (out.tour as Record<string, unknown>).resend = tourResend;
      record(
        "tour_resend_accepted",
        !!tourResend?.id,
        `id=${tourLog.provider_message_id} last_event=${tourResend?.last_event ?? "unknown"}`,
      );
    } else {
      record("tour_resend_accepted", false, "no provider id");
    }

    const overdueSend = await processObligationReminders({
      reminderIds: [created.overdueRemId!],
      venueId: FANCY,
    });
    (out.overdueSend as Record<string, unknown>).processorResult = overdueSend;
    const overdueAfter = await reminderRow(admin, created.overdueRemId!);
    record(
      "overdue_payment_sent",
      overdueSend.sent >= 1 && overdueAfter?.status === "sent",
      `result=${JSON.stringify(overdueSend)} status=${overdueAfter?.status}`,
    );
    const { data: payLog } = await admin
      .from("notification_log")
      .select("id,provider_message_id,recipient_email,subject,source_type,status,body_preview")
      .eq("source_id", created.overdueRemId!)
      .order("sent_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    (out.overdueSend as Record<string, unknown>).log = payLog;
    record(
      "overdue_log_is_task_reminder",
      payLog?.source_type === "task_reminder" && payLog?.status === "sent",
      `source_type=${payLog?.source_type} status=${payLog?.status}`,
    );
    record(
      "overdue_recipient_resolved",
      payLog?.recipient_email === CLIENT_EMAIL,
      `to=${payLog?.recipient_email}`,
    );
    record(
      "overdue_template",
      (payLog?.subject ?? "").includes("Payment overdue") &&
        (payLog?.subject ?? "").includes("Final balance"),
      `subject=${payLog?.subject}`,
    );

    const payProvider = payLog?.provider_message_id ?? null;
    if (payProvider) {
      const accepted = await getResendEmail(apiKey, payProvider);
      const delivered = await waitResendEvent(apiKey, payProvider);
      (out.overdueSend as Record<string, unknown>).providerId = payProvider;
      (out.overdueSend as Record<string, unknown>).resendAccepted = accepted;
      (out.overdueSend as Record<string, unknown>).resendDelivery = delivered;
      record(
        "overdue_resend_accepted",
        !!accepted?.id,
        `id=${payProvider} last_event=${delivered?.last_event ?? accepted?.last_event ?? "unknown"}`,
      );
    } else {
      record("overdue_resend_accepted", false, "no provider id");
    }

    const duplicate = await processObligationReminders({
      reminderIds: [created.overdueRemId!],
      venueId: FANCY,
    });
    (out.duplicate as Record<string, unknown>).processorResult = duplicate;
    const { count: payLogCount } = await admin
      .from("notification_log")
      .select("id", { count: "exact", head: true })
      .eq("source_id", created.overdueRemId!)
      .eq("status", "sent");
    record(
      "duplicate_does_not_resend",
      duplicate.sent === 0 && (payLogCount ?? 0) === 1,
      `second=${JSON.stringify(duplicate)} log_count=${payLogCount}`,
    );

    const skipPaid = await processObligationReminders({
      reminderIds: [created.paidRemId!],
      venueId: FANCY,
    });
    const paidAfter = await reminderRow(admin, created.paidRemId!);
    (out.skipPaid as Record<string, unknown>).processorResult = skipPaid;
    record(
      "paid_line_skipped_no_lease",
      skipPaid.skipped >= 1 && skipPaid.sent === 0 && paidAfter?.status === "skipped",
      `result=${JSON.stringify(skipPaid)} status=${paidAfter?.status}`,
    );

    const skipCancelled = await processObligationReminders({
      reminderIds: [created.cancelledRemId!],
      venueId: FANCY,
    });
    const cancelledAfter = await reminderRow(admin, created.cancelledRemId!);
    (out.skipCancelled as Record<string, unknown>).processorResult = skipCancelled;
    record(
      "cancelled_line_skipped",
      skipCancelled.skipped >= 1 && skipCancelled.sent === 0 && cancelledAfter?.status === "skipped",
      `result=${JSON.stringify(skipCancelled)} status=${cancelledAfter?.status}`,
    );

    const deferred = await processObligationReminders({
      reminderIds: [created.deferredRemId!],
      venueId: FANCY,
    });
    const deferredAfter = await reminderRow(admin, created.deferredRemId!);
    (out.deferred as Record<string, unknown>).processorResult = deferred;
    record(
      "leased_reminder_deferred",
      deferred.sent === 0 &&
        deferred.deferred >= 1 &&
        deferredAfter?.status === "pending" &&
        Math.abs(Date.parse(deferredAfter?.next_attempt_at ?? "") - Date.parse(leaseFuture)) < 1000,
      `result=${JSON.stringify(deferred)} status=${deferredAfter?.status} next=${deferredAfter?.next_attempt_at}`,
    );

    const contractSend = await processObligationReminders({
      reminderIds: [created.contractRemId!],
      venueId: FANCY,
    });
    const contractAfter = await reminderRow(admin, created.contractRemId!);
    (out.contract as Record<string, unknown>).processorResult = contractSend;
    record(
      "contract_processor_sends",
      contractSend.sent >= 1 && contractAfter?.status === "sent",
      `result=${JSON.stringify(contractSend)} status=${contractAfter?.status}`,
    );
    const { data: conLog } = await admin
      .from("notification_log")
      .select("provider_message_id,recipient_email,subject,source_type")
      .eq("source_id", created.contractRemId!)
      .order("sent_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    (out.contract as Record<string, unknown>).log = conLog;
    if (conLog?.provider_message_id) {
      const conResend = await waitResendEvent(apiKey, conLog.provider_message_id);
      (out.contract as Record<string, unknown>).resend = conResend;
      record(
        "contract_resend_accepted",
        !!conResend?.id,
        `id=${conLog.provider_message_id} last_event=${conResend?.last_event ?? "unknown"}`,
      );
    } else {
      record("contract_resend_accepted", false, "no provider id");
    }

    const skippedFeedback = sendNowFeedback({
      processed: skipPaid.processed + skipCancelled.processed,
      sent: 0,
      failed: 0,
      skipped: skipPaid.skipped + skipCancelled.skipped,
      deferred: 0,
      errors: [],
    });
    const deferredFeedback = sendNowFeedback({
      processed: deferred.processed,
      sent: 0,
      failed: 0,
      skipped: 0,
      deferred: deferred.deferred,
      errors: [],
    });
    const sentFeedback = sendNowFeedback(overdueSend);
    const emptyFeedback = sendNowFeedback({
      processed: 0,
      sent: 0,
      failed: 0,
      skipped: 0,
      deferred: 0,
      errors: [],
    });
    (out.sendNow as Record<string, unknown>).skipped = skippedFeedback;
    (out.sendNow as Record<string, unknown>).deferred = deferredFeedback;
    (out.sendNow as Record<string, unknown>).sent = sentFeedback;
    (out.sendNow as Record<string, unknown>).empty = emptyFeedback;
    record(
      "send_now_skipped_not_empty",
      skippedFeedback.kind === "skipped" && !/Nothing was due/.test(skippedFeedback.message),
      skippedFeedback.message,
    );
    record(
      "send_now_deferred_not_empty",
      deferredFeedback.kind === "deferred" && !/Nothing was due/.test(deferredFeedback.message),
      deferredFeedback.message,
    );
    record("send_now_sent", sentFeedback.kind === "sent", sentFeedback.message);
    record(
      "send_now_empty",
      emptyFeedback.kind === "empty" && emptyFeedback.message === "Nothing was due to send.",
      emptyFeedback.message,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : JSON.stringify(err);
    record("fatal", false, msg);
    out.ok = false;
  } finally {
    const willowAfter = await snapshotWillow(admin);
    (out.willowGrove as Record<string, unknown>).after = willowAfter;
    const beforeIds = (willowBefore as Array<{ id: string; status: string; next_attempt_at: string }>)
      .map((r) => `${r.id}:${r.status}:${r.next_attempt_at}`)
      .sort()
      .join("|");
    const afterIds = willowAfter
      .map((r) => `${r.id}:${r.status}:${r.next_attempt_at}`)
      .sort()
      .join("|");
    record(
      "willow_grove_untouched",
      beforeIds === afterIds,
      `before=${willowBefore.length} after=${willowAfter.length}`,
    );
    await cleanup(admin).catch((e) => console.error("cleanup", e));
  }

  out.checks = checks;
  out.ok = checks.every((c) => c.pass);
  const json = JSON.stringify(out, null, 2);
  writeFileSync(`${OUT_REPO}/results.json`, json);
  writeFileSync(join(OUT_DESKTOP, "payment-reminder-processor-results.json"), json);
  console.log(
    JSON.stringify(
      {
        ok: out.ok,
        checks: checks.length,
        failed: checks.filter((c) => !c.pass).map((c) => c.name),
      },
      null,
      2,
    ),
  );
  process.exit(out.ok ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  const payload = JSON.stringify({ ok: false, error: String(err), checks }, null, 2);
  mkdirSync(OUT_REPO, { recursive: true });
  mkdirSync(OUT_DESKTOP, { recursive: true });
  writeFileSync(`${OUT_REPO}/results.json`, payload);
  writeFileSync(join(OUT_DESKTOP, "payment-reminder-processor-results.json"), payload);
  process.exit(1);
});
