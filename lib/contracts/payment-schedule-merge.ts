/**
 * Pick the booking's payment schedule for contract materialization.
 *
 * Canonical relation is the existing payment_schedules row:
 *   event_id when the celebration already has an Event,
 *   else client_id when the plan was created before an Event exists.
 * Do not invent a second financial source.
 * A contract lists live plans for this booking. When a package total is
 * agreed, only a plan for that same amount is the contract payment plan.
 */

export type PaymentScheduleBookingRef = {
  eventId: string | null;
  clientId: string | null;
  invoiceStatus?: string | null;
  totalAmount?: number | null;
  invoiceTotal?: number | null;
};

function bookingSchedules<T extends PaymentScheduleBookingRef>(
  schedules: T[],
  opts: { eventId?: string | null; clientId?: string | null },
): T[] {
  const eventId = opts.eventId?.trim() || "";
  const clientId = opts.clientId?.trim() || "";

  if (eventId) {
    const forEvent = schedules.filter((s) => s.eventId === eventId);
    if (forEvent.length > 0) return forEvent;
  }

  if (clientId) {
    return schedules.filter((s) => s.clientId === clientId);
  }

  return [];
}

export function pickPaymentScheduleForBooking<T extends PaymentScheduleBookingRef>(
  schedules: T[],
  opts: { eventId?: string | null; clientId?: string | null },
): T | null {
  return bookingSchedules(schedules, opts)[0] ?? null;
}

/** Draft and void invoices are not the payment plan a contract should describe. */
export function contractEligibleSchedules<T extends PaymentScheduleBookingRef>(
  schedules: T[],
  opts: { eventId?: string | null; clientId?: string | null },
): T[] {
  return bookingSchedules(schedules, opts).filter((schedule) => {
    const status = schedule.invoiceStatus ?? null;
    return status !== "void" && status !== "draft";
  });
}

function scheduleContractAmount(schedule: PaymentScheduleBookingRef): number | null {
  if (schedule.invoiceTotal != null && Number.isFinite(schedule.invoiceTotal)) {
    return schedule.invoiceTotal;
  }
  if (schedule.totalAmount != null && Number.isFinite(schedule.totalAmount)) {
    return schedule.totalAmount;
  }
  return null;
}

/**
 * A package agreement keeps its own total. Only a live plan for that same
 * amount belongs on the contract. A later invoice for a different amount
 * must not replace the agreed payment terms.
 */
export function schedulesForContractDocument<T extends PaymentScheduleBookingRef>(
  schedules: T[],
  opts: {
    eventId?: string | null;
    clientId?: string | null;
    contractedTotal?: number | null;
  },
): T[] {
  const eligible = contractEligibleSchedules(schedules, opts);
  const contracted = opts.contractedTotal;
  if (contracted == null || !Number.isFinite(contracted)) return eligible;
  return eligible.filter((schedule) => {
    const amount = scheduleContractAmount(schedule);
    return amount != null && Math.abs(amount - contracted) < 0.005;
  });
}
