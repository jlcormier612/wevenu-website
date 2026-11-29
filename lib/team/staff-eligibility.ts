/**
 * Staff eligibility for confidential operational access and notifications.
 * Invitation-class messages are separate and may still target pending invitees.
 *
 * Team settings may list pending invitations for management; assignment pickers
 * and confidential delivery must use the accepted+active gate.
 */

export type StaffEligibilitySnapshot = {
  isActive: boolean | null | undefined;
  acceptedAt: string | null | undefined;
  userId?: string | null | undefined;
};

/** Confidential ops / New Message assignee eligibility: active + accepted. */
export function staffEligibleForConfidentialOps(staff: StaffEligibilitySnapshot): boolean {
  if (staff.isActive === false) return false;
  if (!staff.acceptedAt) return false;
  return true;
}

/** Sales owner / assignment picker: active + accepted (bound Auth preferred but not required). */
export function staffEligibleForAssignment(staff: StaffEligibilitySnapshot): boolean {
  return staffEligibleForConfidentialOps(staff);
}

/** Delivery-time re-check for queued confidential staff notifications. */
export function staffEligibleForNotificationDelivery(staff: StaffEligibilitySnapshot): boolean {
  return staffEligibleForConfidentialOps(staff);
}
