/**
 * Payments domain types (Sprint 16 — Payments Foundation).
 */

/** "processing" — an ACH bank debit that's been initiated but hasn't settled yet (Stripe Connect, Sprint 4). Card payments go straight pending -> paid and never pass through it. */
export type PaymentItemStatus =
  | "pending"
  | "processing"
  | "overdue"
  | "partially_paid"
  | "paid"
  | "cancelled"
  | "partially_refunded"
  | "refunded";

/**
 * Authoritative role for a schedule line — set at creation from presets /
 * explicit coordinator choice. Never inferred from label at completion.
 * Null = legacy row (pre–Impl 7); not treated as Final Payment obligation.
 */
export type PaymentObligationKind =
  | "deposit"
  | "installment"
  | "final"
  | "other"
  | "booking_retainer";

export type PaymentSchedule = {
  id: string;
  venueId: string;
  clientId: string | null;
  eventId: string | null;
  invoiceId: string | null;   // links schedule to its source invoice (Sprint 22)
  invoiceStatus?: string | null;
  invoiceTotal?: number | null;
  invoiceBalanceDue?: number | null;
  invoiceNumber?: string | null;
  title: string;
  totalAmount: number;
  currency: string;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  // Embedded from joins
  clientName: string | null;
  eventDate: string | null;
  /** Event booking commitment date — system-of-record for "At booking" timing. */
  bookedAt: string | null;
  excludeFromBusinessReporting?: boolean;
  /**
   * Booking Financial Architecture Phase 3c — the Invoice total a
   * coordinator last explicitly reviewed and accepted via "Keep Existing
   * Schedule" or "Collect Remaining Balance Manually." Null = never
   * acknowledged. A Payment Plan's total never moves on its own; this only
   * ever remembers what a human already looked at and decided was fine.
   */
  acknowledgedInvoiceTotal: number | null;
};

/** Booking Financial Architecture Phase 3c — never derived from a timestamp; a direct comparison of the schedule's own total against its Invoice's current total. */
export type PaymentPlanReviewStatus = "current" | "needs_review";

export type PaymentLineItem = {
  id: string;
  venueId: string;
  scheduleId: string;
  label: string;
  amount: number;
  dueDate: string | null;
  status: PaymentItemStatus;
  /** Null on legacy rows — never treat null as final. */
  obligationKind: PaymentObligationKind | null;
  paidAt: string | null;
  paidAmount: number | null;
  paymentMethod: string | null;
  referenceNumber: string | null;
  notes: string | null;
  sortOrder: number;
  refundedAmount: number;
  refundedAt: string | null;
  refundReason: string | null;
  quickbooksSyncStatus: "not_synced" | "pending" | "synced" | "failed";
  stripePaymentIntentId: string | null;
  stripeCheckoutSessionId: string | null;
  stripePaymentMethodType: "card" | "us_bank_account" | null;
  /** Method fee collected with this payment; not part of invoice balance. */
  methodFeeAmount: number;
  methodFeeKind: "card" | "venmo_zelle" | null;
  methodFeeRefundedAmount: number;
  /** Tax collected on the method fee; not part of invoice balance. */
  methodFeeTaxAmount?: number;
  methodFeeTaxRefundedAmount?: number;
  pendingMethodFeeAmount: number;
  pendingMethodFeeKind: "card" | "venmo_zelle" | null;
  createdAt: string;
  updatedAt: string;
};

/** Defaults for PaymentLineItem method-fee fields (no fee on the installment). */
export const NO_METHOD_FEE_FIELDS = {
  methodFeeAmount: 0,
  methodFeeKind: null as "card" | "venmo_zelle" | null,
  methodFeeRefundedAmount: 0,
  pendingMethodFeeAmount: 0,
  pendingMethodFeeKind: null as "card" | "venmo_zelle" | null,
};

export type PaymentActivity = {
  id: string;
  venueId: string;
  scheduleId: string;
  type: string;
  title: string;
  description: string | null;
  createdAt: string;
};

/** `voided`: the invoice was voided, so nothing on the plan can be collected. */
export type PaymentScheduleStatus = "complete" | "attention" | "processing" | "on_track" | "no_payments" | "voided";

/** Schedule with all related data for the detail page. */
export type PaymentScheduleWithDetails = PaymentSchedule & {
  lineItems: PaymentLineItem[];
  activities: PaymentActivity[];
  // Computed
  totalPaid: number;
  balance: number;
  overdueCount: number;
  scheduleStatus: PaymentScheduleStatus;
};

/** Summary for the list page (line items aggregated). */
export type PaymentScheduleSummary = PaymentSchedule & {
  totalPaid: number;
  balance: number;
  overdueCount: number;
  refundedCount: number;
  partiallyRefundedCount: number;
  pendingCount: number;
  scheduleStatus: PaymentScheduleStatus;
  /** Collected above the schedule total. Shown on the payments list. */
  overpaid: number;
};

/**
 * Booking Financial Architecture Phase 1 (docs/booking-financial-architecture-
 * roadmap.md): a Payment Schedule is always linked to an Invoice — its total
 * is derived server-side from invoice.total, never typed here. `clientId`/
 * `eventId` are likewise derived from the invoice, not re-entered.
 */
export type ScheduleInput = {
  title: string;
  invoiceId: string;
  notes: string;
};

export type LineItemInput = {
  label: string;
  amount: string;
  dueDate: string;
  /**
   * Required for new creates. Never defaulted from label.
   * Updates may omit to leave the stored kind unchanged.
   */
  obligationKind?: PaymentObligationKind;
};

export type MarkPaidInput = {
  paidAmount: string;
  paymentMethod: string;
  referenceNumber: string;
  paidDate: string;
  notes: string;
  /**
   * Optional client idempotency key. Identical retries for the same unpaid
   * installment must not create a second financial movement.
   */
  idempotencyKey?: string;
  /** Method fee stored separately from the installment paid amount. */
  methodFeeAmount?: number;
  methodFeeKind?: "card" | "venmo_zelle" | null;
  /** Tax collected on the method fee. Not part of the installment. */
  methodFeeTaxAmount?: number;
};

export type OfflinePaymentRecordResult = {
  itemId: string;
  itemLabel: string;
  amountRecorded: number;
  installmentStatus: PaymentItemStatus;
  installmentRemaining: number;
  invoiceStatus: string | null;
  invoiceBalanceDue: number | null;
  planPaidInstallments: number;
  planTotalInstallments: number;
  planPaidAmount: number;
  planRemainingAmount: number;
  alreadyRecorded?: boolean;
};

export type PaymentErrors = Record<string, string>;

export type PaymentActionResult =
  | {
      ok: true;
      /** Paid-in-full Luv (`final_payment_received`) — unchanged semantics. */
      celebrated?: boolean;
      /** Final Payment obligation Luv (`final_payment_obligation_paid`) — first win only. */
      obligationCelebrated?: boolean;
      /** Canonical booking transition just succeeded — celebrate once. */
      bookingCelebration?: { clientId: string; eventId: string };
      /** Explicit offline recording summary for UI confirmation. */
      offlineRecord?: OfflinePaymentRecordResult;
      /** The action worked, but staff still have something to finish. */
      warning?: string;
    }
  | { ok: false; errors?: PaymentErrors; message?: string };

export type CreateScheduleResult =
  | { ok: true; scheduleId: string }
  | { ok: false; errors?: PaymentErrors; message?: string };

export type CreateRetainerResult =
  | { ok: true; invoiceId: string; scheduleId: string }
  | { ok: false; message: string };

export type AddLineItemResult =
  | { ok: true; item: PaymentLineItem }
  | { ok: false; errors?: PaymentErrors; message?: string };

/** Booking Financial Architecture Phase 3c — the four resolution paths for a Needs Review Payment Plan. Always a human choice; the system never picks one. */
export type ScheduleReviewAction = "keep" | "regenerate" | "add_installment" | "collect_manually";
