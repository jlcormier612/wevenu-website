/**
 * Void invoices stay off the portal payment RPC so checkout cannot collect them.
 * The couple still needs to see that the invoice was voided, what was paid,
 * and that nothing is due.
 */

export type VoidedPortalInvoice = {
  id: string;
  invoiceNumber: string;
  displayName: string | null;
  dueDate: string | null;
  total: number;
  balanceDue: number;
  status: "void";
};

export type VoidedPortalSchedule = {
  id: string;
  title: string | null;
  totalAmount: number;
  currency: string | null;
  notes: string | null;
  invoiceId: string;
  displayName: string | null;
  invoiceNumber: string;
  createdAt: string | null;
  lineItems: Array<{
    id: string;
    label: string;
    amount: number;
    dueDate: string | null;
    status: string;
    paidAt: string | null;
    paidAmount: number | null;
    refundedAmount: number;
    paymentMethod: string | null;
    obligationKind: string | null;
    sortOrder: number | null;
  }>;
};

type QueryResult = { data: unknown; error: { message: string } | null };

type AdminClient = {
  // Supabase's generated client is wider than this read helper needs.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
};

export async function loadVoidedPortalPayments(
  admin: AdminClient,
  venueId: string,
  clientId: string,
): Promise<{ invoices: VoidedPortalInvoice[]; schedules: VoidedPortalSchedule[] }> {
  const { data: invoiceRows, error: invoiceError }: QueryResult = await admin
    .from("invoices")
    .select("id, invoice_number, display_name, due_date, total, balance_due, status")
    .eq("venue_id", venueId)
    .eq("client_id", clientId)
    .eq("status", "void")
    .eq("is_couple_visible", true);
  if (invoiceError) throw new Error(invoiceError.message);

  const invoices = ((invoiceRows ?? []) as Array<{
    id: string;
    invoice_number: string;
    display_name: string | null;
    due_date: string | null;
    total: number;
    balance_due: number;
  }>).map((row) => ({
    id: row.id,
    invoiceNumber: row.invoice_number,
    displayName: row.display_name,
    dueDate: row.due_date,
    total: Number(row.total),
    balanceDue: 0,
    status: "void" as const,
  }));
  if (invoices.length === 0) return { invoices: [], schedules: [] };

  const invoiceIds = invoices.map((row) => row.id);
  const { data: scheduleRows, error: scheduleError }: QueryResult = await admin
    .from("payment_schedules")
    .select("id, title, total_amount, currency, notes, invoice_id, created_at")
    .eq("venue_id", venueId)
    .eq("client_id", clientId)
    .in("invoice_id", invoiceIds)
    .order("created_at", { ascending: false });
  if (scheduleError) throw new Error(scheduleError.message);

  const invoiceById = new Map(invoices.map((row) => [row.id, row]));
  const newestByInvoice = new Map<string, {
    id: string;
    title: string | null;
    total_amount: number;
    currency: string | null;
    notes: string | null;
    invoice_id: string;
    created_at: string | null;
  }>();
  for (const row of (scheduleRows ?? []) as Array<{
    id: string;
    title: string | null;
    total_amount: number;
    currency: string | null;
    notes: string | null;
    invoice_id: string;
    created_at: string | null;
  }>) {
    if (!newestByInvoice.has(row.invoice_id)) newestByInvoice.set(row.invoice_id, row);
  }

  const scheduleIds = [...newestByInvoice.values()].map((row) => row.id);
  const { data: lineRows, error: lineError }: QueryResult = scheduleIds.length === 0
    ? { data: [], error: null }
    : await admin
      .from("payment_line_items")
      .select("id, schedule_id, label, amount, due_date, status, paid_at, paid_amount, refunded_amount, payment_method, obligation_kind, sort_order")
      .eq("venue_id", venueId)
      .in("schedule_id", scheduleIds)
      .neq("status", "cancelled");
  if (lineError) throw new Error(lineError.message);

  const linesBySchedule = new Map<string, VoidedPortalSchedule["lineItems"]>();
  for (const line of (lineRows ?? []) as Array<{
    id: string;
    schedule_id: string;
    label: string;
    amount: number;
    due_date: string | null;
    status: string;
    paid_at: string | null;
    paid_amount: number | null;
    refunded_amount: number | null;
    payment_method: string | null;
    obligation_kind: string | null;
    sort_order: number | null;
  }>) {
    const list = linesBySchedule.get(line.schedule_id) ?? [];
    list.push({
      id: line.id,
      label: line.label,
      amount: Number(line.amount),
      dueDate: line.due_date,
      status: line.status,
      paidAt: line.paid_at,
      paidAmount: line.paid_amount == null ? null : Number(line.paid_amount),
      refundedAmount: Number(line.refunded_amount ?? 0),
      paymentMethod: line.payment_method,
      obligationKind: line.obligation_kind,
      sortOrder: line.sort_order,
    });
    linesBySchedule.set(line.schedule_id, list);
  }

  const schedules: VoidedPortalSchedule[] = [];
  for (const schedule of newestByInvoice.values()) {
    const invoice = invoiceById.get(schedule.invoice_id);
    if (!invoice) continue;
    const lineItems = (linesBySchedule.get(schedule.id) ?? []).sort((a, b) => {
      const order = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      if (order !== 0) return order;
      return (a.dueDate ?? "").localeCompare(b.dueDate ?? "");
    });
    schedules.push({
      id: schedule.id,
      title: schedule.title,
      totalAmount: Number(schedule.total_amount),
      currency: schedule.currency,
      notes: schedule.notes,
      invoiceId: schedule.invoice_id,
      displayName: invoice.displayName,
      invoiceNumber: invoice.invoiceNumber,
      createdAt: schedule.created_at,
      lineItems,
    });
  }

  return { invoices, schedules };
}
