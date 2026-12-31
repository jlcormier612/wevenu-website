/**
 * Commercial artifact states for the Lead and Client workspaces.
 * Independent of the sales pipeline and of events.booked_at.
 * A selected package is not a sent proposal. A share link is not an email.
 * A Proposal row requires an actual L1 commercial_proposals record.
 */

import { remainingBalanceLine } from "@/lib/payments/split-installment";
import type { CommercialSelection } from "@/lib/commercial-selections/types";
import { deriveContractSigningUiState } from "@/lib/contracts/signers";
import { formatCurrency } from "@/lib/invoices/constants";

import type { JourneyContract, JourneyPaymentLine, JourneyProposal } from "@/lib/booking-journey/model";
import type { VenueCommercialBookingPrefs } from "@/lib/booking-journey/venue-prefs";

export type CommercialFactKey =
  | "package"
  | "proposal"
  | "contract"
  | "invoice"
  | "payment_plan"
  | "deposit"
  | "booked";

export type CommercialFact = {
  key: CommercialFactKey;
  title: string;
  /** What is true now. Must not call a link "sent" or a selection "accepted". */
  state: string;
  detail: string | null;
};

function stamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function packageFact(selection: CommercialSelection | null): CommercialFact {
  if (!selection) {
    return {
      key: "package",
      title: "Selected Package",
      state: "Not selected",
      detail: "Choosing a package saves it for this opportunity. It does not send anything.",
    };
  }
  const price = `${selection.name} · ${formatCurrency(selection.totalAmount)}`;
  const financialBits: string[] = [
    `Package subtotal ${formatCurrency(selection.packageAmount)}`,
  ];
  if (selection.discountAmount > 0) {
    financialBits.push(
      selection.discountType === "percent" && selection.discountValue != null
        ? `Discount ${selection.discountValue}% (−${formatCurrency(selection.discountAmount)})`
        : `Discount −${formatCurrency(selection.discountAmount)}`,
    );
  }
  if (selection.taxApplied && selection.taxAmount > 0) {
    financialBits.push(
      selection.taxRatePercent != null
        ? `Tax ${selection.taxRatePercent}% (${formatCurrency(selection.taxAmount)})`
        : `Tax ${formatCurrency(selection.taxAmount)}`,
    );
  } else {
    financialBits.push("Tax not applied");
  }
  financialBits.push(`Total amount due ${formatCurrency(selection.totalAmount)}`);
  if (selection.depositAmount > 0) {
    financialBits.push(
      `Deposit allocation ${formatCurrency(selection.depositAmount)} (scheduled — not marked paid until a payment is recorded)`,
    );
  }
  const financialDetail = financialBits.join(" · ");
  // Provenance is commercial_selections.proposal_id — stamped only by
  // approve_commercial_proposal. Venue create/bump never sets it.
  // Do not infer couple choice from acceptToken or offered/accepted status.
  if (selection.proposalId) {
    return {
      key: "package",
      title: "Selected Package",
      state: price,
      detail: `Selected by the couple\n${financialDetail}`,
    };
  }
  const shared = selection.status === "offered" || selection.status === "accepted" || Boolean(selection.acceptToken);
  return {
    key: "package",
    title: "Selected Package",
    state: price,
    detail: `${shared ? "Selected internally" : "Selected internally · Not yet shared"}\n${financialDetail}`,
  };
}

/**
 * Proposal fact — only for an actual L1 commercial_proposals row.
 * Direct Path B selections (proposal_id null) must not invent a Proposal row.
 */
export function proposalFactFromL1(proposal: JourneyProposal): CommercialFact {
  if (proposal.status === "draft") {
    return {
      key: "proposal",
      title: "Proposal",
      state: "Draft",
      detail: "Not shared. Preview does not send it.",
    };
  }
  if (proposal.status === "sent") {
    const when = stamp(proposal.offeredAt);
    return {
      key: "proposal",
      title: "Proposal",
      state: "Sent",
      detail: when
        ? `Sent ${when}. Waiting for the couple to choose.`
        : "Waiting for the couple to choose.",
    };
  }
  if (proposal.status === "selected") {
    return {
      key: "proposal",
      title: "Proposal",
      state: "Option chosen",
      detail: "Waiting for the couple to approve their selection.",
    };
  }
  if (proposal.status === "approved") {
    const when = stamp(proposal.offeredAt);
    return {
      key: "proposal",
      title: "Proposal",
      state: "Approved",
      detail: when
        ? `Approved. One package selection was created from their choice.`
        : "Approved. One package selection was created from their choice.",
    };
  }
  if (proposal.status === "withdrawn") {
    return {
      key: "proposal",
      title: "Proposal",
      state: "Withdrawn",
      detail: "You continued manually. The proposal link is no longer an approval path.",
    };
  }
  if (proposal.status === "superseded") {
    return {
      key: "proposal",
      title: "Proposal",
      state: "Replaced",
      detail: null,
    };
  }
  return {
    key: "proposal",
    title: "Proposal",
    state: proposal.status,
    detail: null,
  };
}

export function contractFact(contract: JourneyContract | null): CommercialFact {
  if (!contract) {
    return {
      key: "contract",
      title: "Contract",
      state: "Not created",
      detail: "Accepting a package does not execute the contract.",
    };
  }
  const ui = deriveContractSigningUiState({
    status: contract.status,
    venueSigned: contract.venueSigned ?? false,
    requiredClientTotal: contract.requiredClientTotal ?? 0,
    requiredClientSigned: contract.requiredClientSigned ?? 0,
    expiresAt: null,
  });
  const detail =
    contract.status === "draft"
      ? "Draft. Not sent."
      : contract.status === "sent"
        ? "The client signs first. The venue signs second."
        : contract.status === "signed"
          ? "Fully executed. Client signature alone does not reach this state."
          : null;
  return { key: "contract", title: "Contract", state: ui.label, detail };
}

export function invoiceFact(invoiceId: string | null | undefined): CommercialFact {
  if (!invoiceId) {
    return {
      key: "invoice",
      title: "Booking Invoice",
      state: "Not created",
      detail: "Selecting a package does not create an invoice.",
    };
  }
  return {
    key: "invoice",
    title: "Booking Invoice",
    state: "On file",
    detail: "Open the invoice to preview it and to see whether it was issued or emailed. This list does not call it sent.",
  };
}

function formatInstallmentDue(dueDate: string | null | undefined, today?: string): string {
  if (!dueDate) return "date not set";
  if (today && dueDate === today) return "today";
  const date = new Date(`${dueDate}T12:00:00`);
  if (Number.isNaN(date.getTime())) return dueDate;
  return date.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

export function paymentPlanFact(
  lines: JourneyPaymentLine[],
  today?: string,
): CommercialFact {
  const voided = lines.filter((line) => line.status !== "cancelled" && line.invoiceStatus === "void");
  const active = lines.filter((line) => line.status !== "cancelled" && line.invoiceStatus !== "void");
  if (active.length === 0 && voided.length > 0) {
    const paidAmount = voided.reduce((sum, line) => {
      if (line.status === "paid" || line.status === "partially_paid" || line.status === "partially_refunded" || line.status === "refunded") {
        const collected = line.paidAmount ?? (line.status === "paid" ? line.amount : 0);
        return sum + Math.max(0, collected - (line.refundedAmount ?? 0));
      }
      return sum;
    }, 0);
    const refundedAmount = voided.reduce((sum, line) => sum + Math.max(0, Number(line.refundedAmount ?? 0)), 0);
    return {
      key: "payment_plan",
      title: "Payment plan",
      state: "Invoice voided",
      detail: [
        `Amount paid ${formatCurrency(paidAmount)}`,
        refundedAmount > 0.009 ? `Refunded ${formatCurrency(refundedAmount)}` : null,
        "Nothing is due.",
      ].filter(Boolean).join("\n"),
    };
  }
  if (active.length === 0) {
    return {
      key: "payment_plan",
      title: "Payment plan",
      state: "Not configured",
      detail: null,
    };
  }
  const isSettled = (line: JourneyPaymentLine) =>
    line.invoiceBalanceDue != null && Number(line.invoiceBalanceDue) <= 0.009;
  const paidInstallments = active.filter((line) => {
    if (line.status === "paid") return true;
    if (line.status === "partially_paid" && isSettled(line)) return true;
    if (line.status !== "partially_refunded") return false;
    const kept = Math.max(0, Number(line.paidAmount ?? line.amount) - Number(line.refundedAmount ?? 0));
    return kept > 0.009;
  }).length;
  const paidAmount = active.reduce((sum, line) => {
    if (line.status === "paid" || line.status === "partially_paid" || line.status === "partially_refunded" || line.status === "refunded") {
      const collected = line.paidAmount ?? (line.status === "paid" ? line.amount : 0);
      return sum + Math.max(0, collected - (line.refundedAmount ?? 0));
    }
    return sum;
  }, 0);
  const invoiceIds = new Set(active.map((line) => line.invoiceId).filter((id): id is string => Boolean(id)));
  const invoiceTotals = [...invoiceIds].map((id) => active.find((line) => line.invoiceId === id));
  const hasInvoiceTotals = invoiceTotals.length > 0 && invoiceTotals.every((line) => line?.invoiceTotal != null && line.invoiceBalanceDue != null);
  const planTotal = hasInvoiceTotals
    ? invoiceTotals.reduce((sum, line) => sum + Number(line?.invoiceTotal ?? 0), 0)
    : active.reduce((sum, line) => sum + line.amount, 0);
  const remainingAmount = hasInvoiceTotals
    ? invoiceTotals.reduce((sum, line) => sum + Math.max(0, Number(line?.invoiceBalanceDue ?? 0)), 0)
    : Math.max(0, planTotal - paidAmount);
  const nextOpen = active.find(
    (line) => (line.status === "overdue" || line.status === "partially_paid" || line.status === "pending")
      && line.amount > 0 && !isSettled(line),
  );
  const installmentLine = (line: JourneyPaymentLine) => {
    const when = formatInstallmentDue(line.dueDate, today);
    const name = line.label?.trim() || (
      line.obligationKind === "deposit" ? "Initial payment"
        : line.obligationKind === "booking_retainer" ? "Booking retainer"
          : line.obligationKind === "final" ? "Final payment"
            : "Installment"
    );
    if (line.status === "paid") return `${name} — Paid (${formatCurrency(line.amount)})`;
    if (line.status === "refunded") return `${name} — Refunded`;
    if (line.status === "partially_refunded") {
      const retained = Math.max(0, (line.paidAmount ?? line.amount) - (line.refundedAmount ?? 0));
      return `${name} — Partially refunded (${formatCurrency(retained)} kept)`;
    }
    const settled = isSettled(line);
    if (line.status === "partially_paid" && settled) return `${name} — Paid (${formatCurrency(line.paidAmount ?? 0)})`;
    if ((line.status === "pending" || line.status === "overdue") && (settled || !(line.amount > 0))) return `${name} — Nothing due`;
    const openAmount = line.invoiceBalanceDue == null
      ? line.amount
      : Math.min(line.amount, Math.max(0, Number(line.invoiceBalanceDue)));
    if (line.status === "partially_paid") {
      const received = line.paidAmount ?? 0;
      const stillDue = Math.min(Math.max(0, line.amount - received), line.invoiceBalanceDue == null ? line.amount : Math.max(0, Number(line.invoiceBalanceDue)));
      return `${name} — ${formatCurrency(received)} paid · ${formatCurrency(stillDue)} remaining · due ${when}`;
    }
    if (line.invoiceStatus === "draft") {
      return `${name} — ${formatCurrency(openAmount)} scheduled on draft · due ${when}`;
    }
    if (line.status === "overdue") return `${name} — ${formatCurrency(openAmount)} overdue · was due ${when}`;
    return `${name} — ${formatCurrency(openAmount)} due ${when}`;
  };
  const invoiceGroups = new Map<string, JourneyPaymentLine[]>();
  for (const line of active) {
    const key = line.invoiceId || line.scheduleId || "unlinked";
    const group = invoiceGroups.get(key) ?? [];
    group.push(line);
    invoiceGroups.set(key, group);
  }
  const grouped = invoiceGroups.size > 1;
  const installmentLines = grouped
    ? [...invoiceGroups.values()].flatMap((group) => {
        const heading = group[0]?.invoiceNumber?.trim() || "Invoice";
        return [heading, ...group.map(installmentLine)];
      })
    : active.map(installmentLine);
  const nextLine = nextOpen
    ? nextOpen.invoiceStatus === "draft"
      ? `Next payment — scheduled ${formatInstallmentDue(nextOpen.dueDate, today)}`
      : `Next payment — Due ${formatInstallmentDue(nextOpen.dueDate, today)}`
    : paidInstallments === active.length || (hasInvoiceTotals && remainingAmount <= 0.009)
      ? "Paid in full"
      : null;
  const detail = [
    `Plan total ${formatCurrency(planTotal)}`,
    `Amount paid ${formatCurrency(paidAmount)}`,
    `Remaining balance ${formatCurrency(remainingAmount)}`,
    ...installmentLines,
    nextLine,
  ].filter(Boolean).join("\n");
  return {
    key: "payment_plan",
    title: "Payment plan",
    state: `${paidInstallments} of ${active.length} paid`,
    detail,
  };
}

export function depositFact(input: {
  selection: CommercialSelection | null;
  lines: JourneyPaymentLine[];
  prefs?: VenueCommercialBookingPrefs | null;
  paymentRequestSent?: boolean;
  today?: string;
}): CommercialFact | null {
  const depositLines = input.lines.filter(
    (item) =>
      (item.obligationKind === "deposit" || item.obligationKind === "booking_retainer")
      && item.status !== "cancelled",
  );
  const line = depositLines.find((item) => item.invoiceStatus !== "void") ?? depositLines[0];
  if (!line) return null;
  const title = line.obligationKind === "booking_retainer" ? "Booking retainer" : "Initial payment";
  if (line.invoiceStatus === "void") {
    return {
      key: "deposit",
      title,
      state: "Invoice voided",
      detail: "Nothing is due.",
    };
  }
  if (line.status === "refunded") {
    return {
      key: "deposit",
      title,
      state: "Refunded",
      detail: "This payment was refunded.",
    };
  }
  if (line.status === "partially_refunded") {
    const retained = Math.max(0, (line.paidAmount ?? line.amount) - (line.refundedAmount ?? 0));
    return {
      key: "deposit",
      title,
      state: "Partially refunded",
      detail: `Amount kept ${formatCurrency(retained)}`,
    };
  }
  if (line.status === "paid") {
    // A deposit finished online after a partial payment sits on a second line.
    const rest = remainingBalanceLine(line, input.lines.filter((item) => item.scheduleId === line.scheduleId));
    const restPaid = rest ? Number(rest.paidAmount ?? (rest.status === "paid" ? rest.amount : 0)) : 0;
    const paid = (line.paidAmount ?? line.amount) + restPaid;
    if (rest && rest.status !== "paid" && rest.status !== "refunded" && rest.status !== "partially_refunded") {
      return {
        key: "deposit",
        title,
        state: "Partially paid",
        detail: `Amount paid ${formatCurrency(paid)} · Remaining on this installment ${formatCurrency(Math.max(0, rest.amount - restPaid))}`,
      };
    }
    return {
      key: "deposit",
      title,
      state: "Paid",
      detail: `Amount paid ${formatCurrency(paid)}`,
    };
  }
  if (line.status === "partially_paid") {
    const received = line.paidAmount ?? 0;
    return {
      key: "deposit",
      title,
      state: "Partially paid",
      detail: `Amount paid ${formatCurrency(received)} · Remaining on this installment ${formatCurrency(Math.max(0, line.amount - received))}`,
    };
  }
  const due = `${formatCurrency(line.amount)} due ${formatInstallmentDue(line.dueDate, input.today)}`;
  if (input.paymentRequestSent) {
    return {
      key: "deposit",
      title,
      state: due,
      detail: "Scheduled — not paid until a payment is recorded.",
    };
  }
  return {
    key: "deposit",
    title,
    state: due,
    detail: "Scheduled on the payment plan — not marked paid until a payment is recorded.",
  };
}

/**
 * Booked fact — informational only. Never derives Booked from payment/agreement.
 * Canonical Booked is bookClient / events.booked_at.
 */
export function bookedFact(): CommercialFact {
  return {
    key: "booked",
    title: "Booked",
    state: "Venue decision",
    detail: "You mark a relationship Booked when you're ready. Payment and agreements do not decide Booked for you.",
  };
}

export function describeCommercialFacts(input: {
  selection: CommercialSelection | null;
  proposal?: JourneyProposal | null;
  contract: JourneyContract | null;
  paymentLines: JourneyPaymentLine[];
  prefs?: VenueCommercialBookingPrefs | null;
  paymentRequestSent?: boolean;
  today?: string;
}): CommercialFact[] {
  const rows: CommercialFact[] = [packageFact(input.selection)];

  // Proposal row only when an actual L1 record exists.
  if (input.proposal) {
    rows.push(proposalFactFromL1(input.proposal));
  }

  rows.push(contractFact(input.contract));
  rows.push(paymentPlanFact(input.paymentLines, input.today));

  const deposit = depositFact({
    selection: input.selection,
    lines: input.paymentLines,
    prefs: input.prefs,
    paymentRequestSent: input.paymentRequestSent,
    today: input.today,
  });
  if (deposit) rows.push(deposit);

  rows.push(bookedFact());
  return rows;
}
