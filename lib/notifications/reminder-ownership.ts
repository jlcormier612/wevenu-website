/**
 * Which processor owns a task_reminders row.
 * Payment, contract, and date-hold rows live on the same table as task/tour
 * reminders but must never be claimed by processReminders.
 */

export function isTaskTourOwnedReminder(row: {
  payment_line_item_id?: string | null;
  contract_id?: string | null;
  date_hold_id?: string | null;
}): boolean {
  return (
    row.payment_line_item_id == null
    && row.contract_id == null
    && row.date_hold_id == null
  );
}

export function isPaymentOwnedReminder(row: {
  payment_line_item_id?: string | null;
}): boolean {
  return row.payment_line_item_id != null;
}

export function isContractOwnedReminder(row: {
  contract_id?: string | null;
}): boolean {
  return row.contract_id != null;
}

export function isHoldOwnedReminder(row: {
  date_hold_id?: string | null;
}): boolean {
  return row.date_hold_id != null;
}
