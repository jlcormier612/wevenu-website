/**
 * Hello to Cheers-branded payment notifications — Sprint 4, Venue Payment
 * Processing, decision §6.4: delivered through the existing Conversation
 * (sender_type: 'system', mirrors lib/tours/communication.ts's
 * findOrCreateConversation() shape exactly), alongside Stripe's own
 * automatic receipt as a redundant processor-level confirmation. Required
 * content: payment amount, invoice reference, remaining balance, next
 * payment due (when the schedule has one) — permanently recorded in
 * Conversation history, not a transient toast.
 */
function formatMoney(amount: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(amount);
}

function formatDate(iso: string): string {
  return new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function findOrCreateConversation(admin: any, venueId: string, relationshipId: string): Promise<string | null> {
  const { data: existing } = await admin.from("conversations")
    .select("id").eq("relationship_id", relationshipId).maybeSingle();
  if (existing) return existing.id;

  const { data: created } = await admin.from("conversations")
    .insert({ venue_id: venueId, relationship_id: relationshipId })
    .select("id").single();
  return created?.id ?? null;
}

async function postConversationMessage(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  venueId: string,
  clientId: string,
  body: string,
  channel: "portal" | "internal_note",
): Promise<void> {
  const { data: client } = await admin.from("clients")
    .select("relationship_id").eq("id", clientId).maybeSingle();
  const relationshipId = client?.relationship_id;
  if (!relationshipId) return;

  const conversationId = await findOrCreateConversation(admin, venueId, relationshipId);
  if (!conversationId) return;

  await admin.from("conversation_messages").insert({
    conversation_id: conversationId,
    venue_id: venueId,
    sender_type: "system",
    channel,
    body,
    status: "accepted",
  });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function postSystemMessage(admin: any, venueId: string, clientId: string, body: string): Promise<void> {
  await postConversationMessage(admin, venueId, clientId, body, "portal");
}

type ReceiptContext = {
  installmentAmount: number;
  feeAmount: number;
  feeTaxAmount: number;
  feeLabel: string | null;
  invoiceNumber: string | null;
  balanceDue: number | null;
  nextDueLabel: string | null;
  nextDueDate: string | null;
  nextDueAmount: number | null;
  method: "card" | "us_bank_account";
};

export function buildReceiptBody(ctx: ReceiptContext): string {
  const lines = [
    `Payment received: ${formatMoney(ctx.installmentAmount)} via ${ctx.method === "us_bank_account" ? "ACH bank transfer" : "card"}.`,
  ];
  if (ctx.feeAmount > 0) {
    lines.push(`${ctx.feeLabel ?? "Payment fee"}: ${formatMoney(ctx.feeAmount)}`);
  }
  if (ctx.feeTaxAmount > 0) {
    lines.push(`Tax on ${ctx.feeLabel ? ctx.feeLabel.toLowerCase() : "payment fee"}: ${formatMoney(ctx.feeTaxAmount)}`);
  }
  if (ctx.feeAmount > 0 || ctx.feeTaxAmount > 0) {
    lines.push(`Total charged: ${formatMoney(ctx.installmentAmount + ctx.feeAmount + ctx.feeTaxAmount)}`);
  }
  if (ctx.invoiceNumber) lines.push(`Invoice: ${ctx.invoiceNumber}`);
  if (ctx.balanceDue != null) {
    lines.push(ctx.balanceDue > 0 ? `Remaining balance: ${formatMoney(ctx.balanceDue)}` : "This invoice is now paid in full.");
  }
  if (ctx.nextDueAmount != null && ctx.nextDueDate) {
    lines.push(`Next payment due: ${formatMoney(ctx.nextDueAmount)} (${ctx.nextDueLabel ?? "installment"}) on ${formatDate(ctx.nextDueDate)}`);
  }
  return lines.join("\n");
}

/** Staff-facing failure note. Never stores the raw processor sentence. */
export function staffPaymentFailureNote(label: string, reason: string | null): string {
  const text = (reason ?? "").toLowerCase();
  let detail = "The payment processor declined this payment. Nothing was collected.";
  if (text.includes("insufficient")) {
    detail = "The bank reported insufficient funds. Nothing was collected.";
  } else if (text.includes("microdeposit") || text.includes("verify")) {
    detail = "The bank account still needs verification. Nothing was collected.";
  } else if (text.includes("declin")) {
    detail = "The card was declined. Nothing was collected.";
  } else if (text.includes("expired")) {
    detail = "The card is expired. Nothing was collected.";
  }
  return `Payment failed for ${label}. ${detail}`;
}

/** Posted on checkout.session.completed / a settled ACH payment. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function postPaymentReceivedReceipt(
  admin: any,
  venueId: string,
  clientId: string,
  scheduleId: string,
  paidAmount: number,
  method: "card" | "us_bank_account",
  fee?: { amount: number; taxAmount: number; label: string | null },
): Promise<void> {
  const { data: sch } = await admin.from("payment_schedules").select("invoice_id").eq("id", scheduleId).maybeSingle();
  let invoiceNumber: string | null = null;
  let balanceDue: number | null = null;
  if (sch?.invoice_id) {
    const { data: inv } = await admin.from("invoices").select("invoice_number, balance_due").eq("id", sch.invoice_id).maybeSingle();
    invoiceNumber = inv?.invoice_number ?? null;
    balanceDue = inv?.balance_due != null ? Number(inv.balance_due) : null;
  }

  const { data: next } = await admin.from("payment_line_items")
    .select("label, amount, due_date")
    .eq("schedule_id", scheduleId)
    .in("status", ["pending", "overdue"])
    .order("due_date", { ascending: true, nullsFirst: false })
    .limit(1)
    .maybeSingle();

  const feeAmount = Math.max(0, Number(fee?.amount ?? 0));
  const feeTaxAmount = Math.max(0, Number(fee?.taxAmount ?? 0));
  const installmentAmount = Math.max(0, Math.round((paidAmount - feeAmount - feeTaxAmount) * 100) / 100);
  const body = buildReceiptBody({
    installmentAmount,
    feeAmount,
    feeTaxAmount,
    feeLabel: fee?.label ?? null,
    invoiceNumber,
    balanceDue,
    nextDueLabel: next?.label ?? null,
    nextDueDate: next?.due_date ?? null,
    nextDueAmount: next?.amount != null ? Number(next.amount) : null,
    method,
  });

  await postSystemMessage(admin, venueId, clientId, body);

  await admin.rpc("create_venue_notification", {
    p_venue_id: venueId,
    p_event_id: null,
    p_type: "payment_received",
    p_title: "Payment received",
    p_body: `A payment of ${formatMoney(installmentAmount + feeAmount + feeTaxAmount)} was received.`,
    p_link: "/payments",
    p_emoji: "💳",
  });
}

/** Posted on payment_intent.payment_failed (an ACH debit that failed after initiating). */
export async function postPaymentFailedMessage(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  venueId: string,
  clientId: string,
  label: string,
  reason: string | null,
  lineId?: string | null,
): Promise<void> {
  let lineQuery = admin.from("payment_line_items")
    .select("amount, paid_amount, status, schedule_id")
    .eq("venue_id", venueId);
  lineQuery = lineId ? lineQuery.eq("id", lineId) : lineQuery.eq("label", label);
  const { data: line } = await lineQuery.maybeSingle();
  let invoiceNumber: string | null = null;
  let balanceDue: number | null = null;
  let amount = line?.amount != null ? Number(line.amount) : null;
  if (line?.status === "partially_paid" && amount != null) {
    amount = Math.max(0, Math.round((amount - Number(line.paid_amount ?? 0)) * 100) / 100);
  }
  if (line?.schedule_id) {
    const { data: sch } = await admin.from("payment_schedules").select("invoice_id").eq("id", line.schedule_id).maybeSingle();
    if (sch?.invoice_id) {
      const { data: inv } = await admin.from("invoices").select("invoice_number, balance_due").eq("id", sch.invoice_id).maybeSingle();
      invoiceNumber = inv?.invoice_number ?? null;
      balanceDue = inv?.balance_due != null ? Number(inv.balance_due) : null;
      if (amount != null && balanceDue != null) amount = Math.min(amount, Math.max(0, balanceDue));
    }
  }
  const parts = [
    `The payment for ${label} did not go through. Nothing was collected.`,
  ];
  if (amount != null) parts.push(`Amount: ${formatMoney(amount)}.`);
  if (invoiceNumber) parts.push(`Invoice: ${invoiceNumber}.`);
  if (balanceDue != null) parts.push(`Remaining balance: ${formatMoney(balanceDue)}.`);
  parts.push("You can pay this installment from your payment schedule.");
  const body = parts.join(" ");
  await postSystemMessage(admin, venueId, clientId, body);

  await admin.rpc("create_venue_notification", {
    p_venue_id: venueId,
    p_event_id: null,
    p_type: "payment_failed",
    p_title: "Payment failed",
    p_body: `${label}. The payment was not collected.`,
    p_link: "/payments",
    p_emoji: "⚠️",
  });

  if (reason) {
    await postConversationMessage(
      admin,
      venueId,
      clientId,
      staffPaymentFailureNote(label, reason),
      "internal_note",
    );
  }
}

/** Money was captured for an invoice the couple can no longer pay. Staff must review a refund. */
export async function postCapturedPaymentNeedsReview(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  admin: any,
  venueId: string,
  clientId: string | null,
  input: { amount: number; invoiceNumber: string | null; paymentIntentId: string; reason: string },
): Promise<void> {
  const invoice = input.invoiceNumber ? ` Invoice ${input.invoiceNumber}.` : "";
  const body = `A payment of ${formatMoney(input.amount)} was captured and was not applied.${invoice} ${input.reason} Review this payment for a refund. Reference ${input.paymentIntentId}.`;
  if (clientId) {
    await postConversationMessage(admin, venueId, clientId, body, "internal_note");
  }
  await admin.rpc("create_venue_notification", {
    p_venue_id: venueId,
    p_event_id: null,
    p_type: "payment_failed",
    p_title: "Payment needs review",
    p_body: body,
    p_link: "/payments",
    p_emoji: "⚠️",
  });
}
